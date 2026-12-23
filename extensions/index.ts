import { isAbsolute } from 'node:path';
import { installWorkspaceTrust, isTrustedWorkspace } from '@devastion/lib';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionContext,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static, TProperties } from 'typebox';
import { Check, Errors } from 'typebox/value';

import { bundle, selectedSkills } from './bundle.ts';
import checkpoints from './checkpoints/index.ts';
import doctor from './doctor.ts';
import editor from './editor/index.ts';
import header from './header.ts';
import interviewer from './interviewer.ts';
import memory from './memory/index.ts';
import followup from './followup.ts';
import guard from './guard.ts';
import { approvalQueue } from './sandbox/approval-queue.ts';
import { createApprovalState } from './sandbox/approval-state.ts';
import { sandboxCommands } from './sandbox/commands.ts';
import type { ApprovalState } from './sandbox/approval-state.ts';
import { sandboxExtension } from './sandbox/index.ts';
import type { SandboxRuntime } from './sandbox/runtime.ts';
import type { SandboxConfiguration } from './sandbox/configuration.ts';
import skills from './skills/index.ts';
import statusline from './statusline.ts';
import { runChild } from './subagents/child.ts';
import subagents from './subagents/index.ts';
import { discoverRoles } from './subagents/roles.ts';
import tasks from './tasks.ts';
import telemetry from './telemetry/index.ts';
import usage from './usage.ts';
import verify, { stages, trackEdits } from './verify.ts';

const optionalPath = Type.Optional(
  Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
);
const optionalLimit = Type.Optional(
  Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
);
/** Refuses unknown names, so a misspelled option fails instead of doing nothing. */
function options<Fields extends TProperties>(fields: Fields) {
  return Type.Object(fields, { additionalProperties: false });
}
const optionalToggle = Type.Optional(
  options({ enable: Type.Optional(Type.Boolean()) }),
);
const extensionConfig = options({
  tasks: optionalToggle,
  verify: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      beforeFinish: Type.Optional(
        Type.Array(Type.Enum([...stages], { type: 'string' })),
      ),
    }),
  ),
  usage: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      costLimit: Type.Optional(
        Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()]),
      ),
    }),
  ),
  doctor: optionalToggle,
  prompts: optionalToggle,
  checkpoints: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      automatic: Type.Optional(Type.Boolean()),
      retention: optionalLimit,
    }),
  ),
  editor: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      neovimExecutable: optionalPath,
    }),
  ),
  followup: optionalToggle,
  guard: optionalToggle,
  header: optionalToggle,
  interviewer: optionalToggle,
  memory: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      databasePath: optionalPath,
      autoRecall: Type.Optional(Type.Boolean()),
      maxRecallTokens: optionalLimit,
    }),
  ),
  skills: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      groups: Type.Optional(Type.Array(Type.String())),
      include: Type.Optional(Type.Array(Type.String())),
      exclude: Type.Optional(Type.Array(Type.String())),
    }),
  ),
  statusline: optionalToggle,
  subagents: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      rolesDir: optionalPath,
      taskLimit: optionalLimit,
      parallelLimit: optionalLimit,
      routing: Type.Optional(
        options({
          enable: Type.Optional(Type.Boolean()),
          trace: Type.Optional(
            Type.Union([
              Type.String({ pattern: String.raw`^[\w-]+$` }),
              Type.Null(),
            ]),
          ),
          review: Type.Optional(
            Type.Union([
              Type.String({ pattern: String.raw`^[\w-]+$` }),
              Type.Null(),
            ]),
          ),
          timeoutMs: Type.Optional(
            Type.Integer({ minimum: 1000, maximum: 300_000 }),
          ),
        }),
      ),
    }),
  ),
  telemetry: optionalToggle,
});

export function readExtensionConfig(
  json: string | undefined,
): Static<typeof extensionConfig> {
  const value: unknown = json === undefined ? {} : JSON.parse(json);
  if (!Check(extensionConfig, value)) {
    const [error] = Errors(extensionConfig, value);
    const reason =
      error?.keyword === 'boolean'
        ? 'unknown option'
        : `${error?.message}. Numeric limits must be positive safe integers`;
    throw new Error(
      `Invalid AGENT_BUNDLED_EXTENSIONS configuration at ${error?.instancePath || '/'}: ${reason}.`,
    );
  }
  const databasePath = value.memory?.databasePath;
  if (databasePath && !isAbsolute(databasePath)) {
    throw new Error('Memory database path must be absolute.');
  }
  return value;
}

export function bundledExtensions(
  config: Static<typeof extensionConfig>,
  sandbox?: SandboxRuntime,
  approvalState: ApprovalState = createApprovalState(),
  configuration?: SandboxConfiguration,
): Array<InlineExtension> {
  const extensions: Array<InlineExtension> = [];
  extensions.push((pi) => {
    installWorkspaceTrust(pi);
    sandboxCommands(pi, configuration);
    pi.registerCommand('yolo', {
      description:
        'Toggle automatic approval of eligible requests for this session',
      getArgumentCompletions(prefix) {
        return ['on', 'off', 'status']
          .values()
          .filter((value) => value.startsWith(prefix))
          .map((value) => ({ value, label: value }))
          .toArray();
      },
      async handler(args, ctx) {
        const command = args.trim();
        if (!['', 'on', 'off', 'status'].includes(command)) {
          ctx.ui.notify('Usage: /yolo [on|off|status]', 'warning');
          return;
        }
        if (command === 'status') {
          const protections = sandbox
            ? `network ${sandbox.policy.network}; destructive commands ${sandbox.policy.destructiveCommands}`
            : 'network allow; destructive commands ask';
          ctx.ui.notify(
            `YOLO ${approvalState.enabled ? 'on' : 'off'}; ${protections}; restore and private-file approvals remain unchanged.`,
            'info',
          );
          return;
        }
        if (command === 'off' || (command === '' && approvalState.enabled)) {
          approvalState.disable();
          ctx.ui.setStatus('yolo', undefined);
          ctx.ui.notify('YOLO off.', 'info');
          return;
        }
        if (approvalState.enabled) {
          return;
        }
        if (ctx.mode !== 'tui' || !ctx.hasUI) {
          ctx.ui.notify(
            'Enabling YOLO requires the interactive terminal.',
            'warning',
          );
          return;
        }
        if (!ctx.isIdle()) {
          ctx.ui.notify(
            'Wait for the session to become idle before enabling YOLO.',
            'warning',
          );
          return;
        }
        if (!sandbox && config.guard?.enable === false) {
          ctx.ui.notify(
            'No eligible approval prompts are configured.',
            'warning',
          );
          return;
        }
        const confirmed = await ctx.ui.confirm(
          'Enable YOLO?',
          `Destructive commands and file overwrites will be approved automatically, including in subagents. Network, restore and private-file approvals remain unchanged. ${sandbox ? 'Seatbelt isolation remains active.' : 'Tools retain ordinary user permissions because no sandbox is active.'}`,
        );
        if (confirmed && ctx.isIdle()) {
          approvalState.enable();
          ctx.ui.setStatus('yolo', 'YOLO ON');
          ctx.ui.notify('YOLO on for this session.', 'warning');
        }
      },
    });
    pi.on('session_start', (_event, ctx) => {
      approvalState.reset();
      ctx.ui.setStatus('yolo', undefined);
    });
    pi.on('session_shutdown', (_event, ctx) => {
      approvalState.reset();
      ctx.ui.setStatus('yolo', undefined);
    });
  });
  const automatic =
    config.checkpoints?.enable !== false &&
    config.checkpoints?.automatic !== false;
  // The sandbox has its own approvals. One queue keeps parallel subagents from asking at once.
  const guarded = !sandbox && config.guard?.enable !== false;
  const approve = approvalQueue(
    { network: 'allow', destructiveCommands: 'ask' },
    (text) => text,
    approvalState,
  );
  function childExtensions(context: ExtensionContext, canWrite: boolean) {
    const saves = canWrite && automatic;
    const factories: Array<InlineExtension> = [];
    if (sandbox) {
      factories.push(sandboxExtension(sandbox, context, saves));
    }
    if (guarded) {
      factories.push((pi) => guard(pi, approve, context));
    }
    if (canWrite && config.verify?.beforeFinish?.length) {
      factories.push((pi) => trackEdits(pi, context));
    }
    if (saves) {
      factories.push((pi) =>
        checkpoints(pi, sandbox, config.checkpoints, context),
      );
    }
    return factories;
  }
  if (sandbox) {
    extensions.push(sandboxExtension(sandbox, undefined, automatic));
  }
  if (config.editor?.enable !== false) {
    extensions.push((pi) =>
      editor(pi, config.editor?.neovimExecutable ?? undefined),
    );
  }
  if (guarded) {
    extensions.push((pi) => guard(pi, approve));
  }
  if (config.header?.enable !== false) {
    extensions.push(header);
  }
  if (config.interviewer?.enable !== false) {
    extensions.push(interviewer);
  }
  if (config.memory?.enable !== false) {
    extensions.push((pi) =>
      memory(
        pi,
        (request) =>
          runChild({
            ...request,
            extensions: childExtensions(request.context, false),
          }),
        config.memory?.databasePath,
        sandbox,
        config.memory,
      ),
    );
  }
  if (config.skills?.enable !== false) {
    extensions.push(skills);
  }
  const selected = selectedSkills(config.skills ?? {});
  if (selected.size > 0 || config.prompts?.enable !== false) {
    extensions.push((pi) => bundle(pi, selected));
  }
  if (config.statusline?.enable !== false) {
    extensions.push(statusline);
  }
  if (config.subagents?.enable !== false) {
    extensions.push((pi) =>
      subagents(pi, sandbox, { ...config.subagents, childExtensions }),
    );
  }
  if (config.tasks?.enable !== false) {
    extensions.push(tasks);
  }
  if (config.verify?.enable !== false) {
    extensions.push((pi) => verify(pi, sandbox, config.verify));
  }
  if (config.usage?.enable !== false) {
    extensions.push((pi) => usage(pi, config.usage));
  }
  if (config.checkpoints?.enable !== false) {
    extensions.push((pi) => checkpoints(pi, sandbox, config.checkpoints));
  }
  if (config.doctor?.enable !== false) {
    const disabled = new Set(
      Object.entries(config).flatMap(([name, value]) =>
        value?.enable === false ? [name] : [],
      ),
    );
    const enabled = Object.keys(extensionConfig.properties).filter(
      (name) => !disabled.has(name),
    );
    extensions.push((pi) =>
      doctor(pi, {
        enabled,
        sandbox,
        database: config.memory?.databasePath,
        neovim: config.editor?.neovimExecutable,
        listRoles: (context) =>
          discoverRoles(
            getAgentDir(),
            context.cwd,
            isTrustedWorkspace(context),
            () => true,
            config.subagents?.rolesDir,
          ),
      }),
    );
  }
  if (config.followup?.enable !== false) {
    extensions.push(followup);
  }
  if (config.telemetry?.enable !== false) {
    extensions.push(telemetry);
  }
  return extensions;
}
