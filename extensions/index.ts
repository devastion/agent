import { installWorkspaceTrust, isTrustedWorkspace } from '@devastion/lib';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionContext,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';

import activity from './activity.ts';
import { bundle, selectedSkills } from './bundle.ts';
import checkpoints, { saveFiles } from './checkpoints/index.ts';
import code from './code/index.ts';
import doctor from './doctor.ts';
import editor from './editor/index.ts';
import header from './header.ts';
import interviewer from './interviewer.ts';
import jobs from './jobs/index.ts';
import memory from './memory/index.ts';
import followup from './followup.ts';
import goal from './goal.ts';
import guard from './guard.ts';
import { approvalQueue } from './sandbox/approval-queue.ts';
import { createApprovalState } from './sandbox/approval-state.ts';
import type { ApprovalState } from './sandbox/approval-state.ts';
import { sandboxExtension } from './sandbox/index.ts';
import type { SandboxRuntime } from './sandbox/runtime.ts';
import type { SandboxConfiguration } from './sandbox/configuration.ts';
import runs from './runs.ts';
import { sandboxCommandsExtension } from './sandbox/commands-extension.ts';
import router from './router.ts';
import skills from './skills/index.ts';
import statusline from './statusline.ts';
import { runChild } from './subagents/child.ts';
import subagents from './subagents/index.ts';
import { discoverRoles } from './subagents/roles.ts';
import tasks from './tasks.ts';
import telemetry from './telemetry/index.ts';
import usage from './usage.ts';
import verify, { trackEdits } from './verify.ts';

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
  function childExtensions(
    context: ExtensionContext,
    canWrite: boolean,
    childSandbox: SandboxRuntime | undefined = sandbox,
    previewOnly = false,
  ) {
    const saves = canWrite && automatic && !previewOnly;
    const factories: Array<InlineExtension> = [];
    if (childSandbox) {
      factories.push(sandboxExtension(childSandbox, context, saves));
    }
    if (guarded && !previewOnly) {
      factories.push((pi) => guard(pi, approve, context));
    }
    if (!previewOnly && canWrite && config.verify?.beforeFinish?.length) {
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
  if (config.verify?.enable !== false) {
    extensions.push((pi) => verify(pi, sandbox, config.verify));
  }
  // Project checks run first, so the verifier sees work that passes them.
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
      ),
    );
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
        listRoles,
      }),
    );
  }
  if (config.followup?.enable !== false) {
    extensions.push(followup);
  }
  extensions.push(activity, runs);
  if (config.telemetry?.enable !== false) {
    extensions.push(telemetry);
  }
  return extensions;
}
