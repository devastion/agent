import {
  installWorkspaceTrust,
  isTrustedWorkspace,
} from '@devastion/lib/permissions';
import { sessionCost } from '@devastion/lib/sessions';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionContext,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';

import activity from './subagents/activity.ts';
import { bundle, selectedSkills } from './bundled-resources.ts';
import checkpoints, { saveFiles } from './checkpoints/extension.ts';
import code from './language-server/code-tool.ts';
import doctor from './doctor.ts';
import editor from './editor/extension.ts';
import header from './session-ui/header.ts';
import history from './history/extension.ts';
import interviewer from './ask-user.ts';
import jobs from './jobs/extension.ts';
import loopGuard from './loop-guard/extension.ts';
import memory from './memory/extension.ts';
import notifications from './notifications.ts';
import outputDigest from './output-digest.ts';
import followup from './session-ui/followup.ts';
import goal from './goal/extension.ts';
import planMode from './plan-mode/extension.ts';
import guard from './sandbox/unsandboxed-guard.ts';
import { approvalQueue } from './sandbox/approvals/queue.ts';
import { createApprovalState } from './sandbox/approvals/session-state.ts';
import type { ApprovalState } from './sandbox/approvals/session-state.ts';
import { sandboxExtension } from './sandbox/extension.ts';
import type { SandboxRuntime } from './sandbox/runtime.ts';
import type { SandboxConfiguration } from './sandbox/configuration.ts';
import runs from './telemetry/runs.ts';
import { sandboxCommandsExtension } from './sandbox/register-commands.ts';
import router from './model-router.ts';
import skills from './skills/extension.ts';
import statusline from './session-ui/statusline.ts';
import { runChild } from './subagents/run-child.ts';
import subagents from './subagents/extension.ts';
import { discoverRoles } from './subagents/roles.ts';
import tasks from './tasks.ts';
import toolTimeout from './tool-timeout.ts';
import telemetry from './telemetry/extension.ts';
import usage from './usage.ts';
import verify, { markEdited, trackEdits } from './verify/extension.ts';

import { extensionConfig, readExtensionConfig } from './config.ts';
import type { ExtensionConfig } from './config.ts';

export { readExtensionConfig };

export function bundledExtensions(
  config: ExtensionConfig,
  sandbox?: SandboxRuntime,
  approvalState: ApprovalState = createApprovalState(),
  configuration?: SandboxConfiguration,
  previewSandbox?: (
    workspace: string,
    parentWorkspace: string,
    signal: AbortSignal,
  ) => Promise<SandboxRuntime>,
): Array<InlineExtension> {
  const extensions: Array<InlineExtension> = [];
  extensions.push((pi) => {
    installWorkspaceTrust(pi);
    sandboxCommandsExtension(
      sandbox,
      approvalState,
      configuration,
      config.guard?.enable !== false,
    )(pi);
  });
  // Before the guard, so a blocked call never asks for approval first.
  if (config.planMode?.enable !== false) {
    extensions.push((pi) => planMode(pi, config.router?.build ?? undefined));
  }
  const automatic =
    config.checkpoints?.enable !== false &&
    config.checkpoints?.automatic !== false;

  const guarded = !sandbox && config.guard?.enable !== false;
  const loopGuardEnabled = config.loopGuard?.enable !== false;
  const timeoutEnabled = config.toolTimeout?.enable !== false;
  const openPrompts = { count: 0 };
  const digestEnabled = config.outputDigest?.enable !== false;
  const verifyEnabled = config.verify?.enable !== false;
  const limit =
    config.usage?.enable === false ? null : (config.usage?.costLimit ?? null);
  const sessionLimitReached = (context: ExtensionContext) =>
    limit !== null && sessionCost(context.sessionManager.getEntries()) >= limit;
  const approve = approvalQueue(
    { network: 'allow', destructiveCommands: 'ask' },
    (text) => text,
    approvalState,
  );
  function childExtensions(
    context: ExtensionContext,
    canWrite: boolean,
    childSandbox: SandboxRuntime | undefined = sandbox,
    previewOnly = false,
  ) {
    const saves = canWrite && automatic && !previewOnly;
    const factories: Array<InlineExtension> = [];
    if (loopGuardEnabled) {
      factories.push((pi) => loopGuard(pi));
    }
    if (timeoutEnabled) {
      factories.push((pi) =>
        toolTimeout(pi, config.toolTimeout?.minutes, openPrompts),
      );
    }
    if (digestEnabled) {
      factories.push((pi) => outputDigest(pi));
    }
    if (childSandbox) {
      factories.push(sandboxExtension(childSandbox, context, saves));
    }
    if (guarded && !previewOnly) {
      factories.push((pi) => guard(pi, approve, context));
    }
    if (!previewOnly && canWrite && verifyEnabled) {
      factories.push((pi) => trackEdits(pi, context));
    }
    if (saves) {
      factories.push((pi) =>
        checkpoints(pi, childSandbox, config.checkpoints, context),
      );
    }
    return factories;
  }
  const listRoles = (context: ExtensionContext) =>
    discoverRoles(
      getAgentDir(),
      context.cwd,
      isTrustedWorkspace(context),
      () => true,
      config.subagents?.rolesDir,
    );
  if (sandbox) {
    extensions.push(sandboxExtension(sandbox, undefined, automatic));
  }
  if (config.code?.enable !== false) {
    extensions.push((pi) => code(pi, sandbox));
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
  if (config.history?.enable !== false) {
    extensions.push(history);
  }
  if (loopGuardEnabled) {
    extensions.push(loopGuard);
  }
  if (timeoutEnabled) {
    extensions.push((pi) =>
      toolTimeout(pi, config.toolTimeout?.minutes, openPrompts),
    );
  }
  if (config.interviewer?.enable !== false) {
    extensions.push(interviewer);
  }
  if (config.jobs?.enable !== false) {
    extensions.push((pi) => jobs(pi, sandbox));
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
  if (config.router?.enable !== false) {
    extensions.push((pi) => router(pi, config.router));
  }
  if (config.skills?.enable !== false) {
    extensions.push(skills);
  }
  const selected = selectedSkills(config.skills ?? {});
  if (selected.size > 0 || config.prompts?.enable !== false) {
    extensions.push((pi) =>
      bundle(pi, selected, config.prompts?.enable !== false),
    );
  }
  if (config.statusline?.enable !== false) {
    extensions.push(statusline);
  }
  if (config.subagents?.enable !== false) {
    extensions.push((pi) =>
      subagents(pi, sandbox, {
        ...config.subagents,
        childExtensions,
        ...(verifyEnabled ? { markEdited } : null),
        ...(previewSandbox ? { previewSandbox } : null),
        ...(config.checkpoints?.enable === false
          ? null
          : {
              saveFiles: (context, paths) =>
                saveFiles(pi, context, paths, {
                  ...config.checkpoints,
                  ...(sandbox ? { sandbox } : null),
                }),
            }),
      }),
    );
  }
  if (config.tasks?.enable !== false) {
    extensions.push(tasks);
  }
  if (verifyEnabled) {
    extensions.push((pi) =>
      verify(pi, sandbox, config.verify, sessionLimitReached),
    );
  }

  if (config.goal?.enable !== false) {
    extensions.push((pi) =>
      goal(
        pi,
        {
          run: (request, canWrite) =>
            runChild({
              ...request,
              extensions: childExtensions(request.context, canWrite),
            }),
          verifier: async (context) =>
            (await listRoles(context)).roles.get('verifier'),
        },
        config.goal,
        sessionLimitReached,
      ),
    );
  }
  if (config.usage?.enable !== false) {
    extensions.push((pi) => usage(pi, config.usage));
  }
  if (config.notifications?.enable !== false) {
    extensions.push(notifications);
  }
  if (digestEnabled) {
    extensions.push(outputDigest);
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
        listRoles,
      }),
    );
  }
  if (config.followup?.enable !== false) {
    extensions.push(followup);
  }
  const timelineEnabled = config.telemetry?.enable !== false;
  extensions.push((pi) => activity(pi, timelineEnabled), runs);
  if (timelineEnabled) {
    extensions.push(telemetry);
  }
  return extensions;
}
