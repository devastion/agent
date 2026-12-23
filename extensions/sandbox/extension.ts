import {
  isFileMutationTool,
  pathFromToolInput,
  resolveToolPath,
} from '@devastion/lib/files';
import {
  isSandboxFileOperation,
  redact,
  secretEvents,
} from '@devastion/lib/permissions';
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { TSchema } from 'typebox';
import { recordAction } from '@devastion/telemetry';
import type { SandboxRuntime } from './runtime.ts';
import { permissionHint } from './access.ts';
import { redactBranchSummary, redactCompaction } from './redact-summaries.ts';

export function sandboxExtension(
  sandbox: SandboxRuntime,
  parent?: ExtensionContext,
  checkpointMutations = false,
) {
  return (pi: ExtensionAPI) => {
    const { redactor } = sandbox;

    pi.events.on(secretEvents.mask, (callback) => {
      if (typeof callback === 'function') {
        // oxlint-disable-next-line quality/no-reflect-apply -- Pi's event bus does not type callback payloads.
        Reflect.apply(callback, undefined, [
          (text: string) => redact(redactor.mask(text)),
          true,
        ]);
      }
    });

    function maskOrStop<T>(context: ExtensionContext, value: T, empty: T): T {
      try {
        return redactor.data(value);
      } catch {
        context.abort();
        if (context.hasUI) {
          context.ui.notify(
            'Agent could not mask configured secrets in this request, so it stopped the turn.',
            'error',
          );
        }
        return empty;
      }
    }
    pi.on('context_with_system', ({ messages }, context) => ({
      messages: maskOrStop(context, messages, []),
    }));
    pi.on('before_provider_request', ({ payload }, context) =>
      maskOrStop<unknown>(context, payload, {}),
    );
    pi.on('session_before_compact', (event) =>
      redactCompaction(redactor, event),
    );
    pi.on('session_before_tree', (event) =>
      redactBranchSummary(redactor, event),
    );
    pi.on('tool_call', ({ toolName }) => {
      if (toolName === 'powershell') {
        return {
          block: true,
          reason: 'PowerShell is unavailable in the Agent sandbox.',
        };
      }
      return undefined;
    });
    pi.on('tool_result', (event, context) => {
      if (
        !event.isError ||
        !isSandboxFileOperation(event.toolName) ||
        !event.content.some(
          (block) =>
            block.type === 'text' && /\b(?:EACCES|EPERM)\b/u.test(block.text),
        )
      ) {
        return undefined;
      }
      const input = pathFromToolInput(event.input);
      if (!input || input.startsWith('file://')) {
        return undefined;
      }
      const hint = permissionHint(
        sandbox.root,
        resolveToolPath(input, context.cwd),
        sandbox.policy,
        isFileMutationTool(event.toolName),
      );
      return {
        content: [...event.content, { type: 'text' as const, text: hint }],
      };
    });
    pi.on('user_bash', (_event, context) => {
      recordAction(parent ?? context, 'user_command', 'submitted');
      return { operations: sandbox.shell(parent ?? context) };
    });

    pi.on('session_start', (_event, context) => {
      if (!parent && context.hasUI && sandbox.gitWarning !== undefined) {
        context.ui.notify(sandbox.gitWarning, 'warning');
      }
    });

    const cwd = process.cwd();
    function registerFile<Params extends TSchema, Details, State>(
      tool: ToolDefinition<Params, Details, State>,
    ) {
      const name = tool.name;
      if (!isSandboxFileOperation(name)) {
        throw new Error(`Unsupported sandbox file tool: ${name}`);
      }
      pi.registerTool({
        ...tool,
        ...(checkpointMutations && isFileMutationTool(tool.name)
          ? { executionMode: 'sequential' as const }
          : null),
        defaultActive: false,
        execute: (_id, args, signal, _update, context) =>
          sandbox.file<Details>(
            name,
            args,
            context.cwd,
            parent ?? context,
            signal,
            tool.name === 'read'
              ? {
                  autoResizeImages: pi.getSettings().images?.autoResize ?? true,
                  resizeOptions: context.model?.inputLimits?.images?.resize,
                }
              : undefined,
          ),
      });
    }
    registerFile(createReadToolDefinition(cwd));
    registerFile(createEditToolDefinition(cwd));
    registerFile(createWriteToolDefinition(cwd));
    registerFile(createGrepToolDefinition(cwd));
    registerFile(createFindToolDefinition(cwd));
    registerFile(createLsToolDefinition(cwd));

    const bash = createBashToolDefinition(cwd, {
      exposeSessionEnvironment: false,
    });
    pi.registerTool({
      ...bash,
      defaultActive: false,
      description: `${bash.description} Set network to true to request network access for this command.${
        sandbox.protectsRepository
          ? ' Git config, Git hooks and .agents are read-only.'
          : ''
      }`,
      parameters: Type.Object({
        ...bash.parameters.properties,
        network: Type.Optional(
          Type.Boolean({
            description: 'Request network access for this invocation only.',
          }),
        ),
      }),
      async execute(id, args, signal, update, context) {
        const { shellCommandPrefix } = pi.getSettings();
        const tool = createBashToolDefinition(cwd, {
          exposeSessionEnvironment: false,
          ...(shellCommandPrefix !== undefined && {
            commandPrefix: shellCommandPrefix,
          }),
          operations: sandbox.shell(parent ?? context, args.network === true),
        });
        const result = await tool.execute(
          id,
          args,
          signal,
          (partial) => update?.(redactor.data(partial)),
          context,
        );
        return redactor.data(result);
      },
    });
  };
}
