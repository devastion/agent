import { isRecord, warn } from '@devastion/lib/diagnostics';
import { isFileMutationTool } from '@devastion/lib/files';
import { chooseOptionIndex, queueUserDialog } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { findModel } from '../model-router.ts';
import { isReadOnlyCommand } from './read-only-commands.ts';

const entryType = 'agent:plan-mode';

const planPrompt =
  'Plan mode is on. Explore with read-only tools; file changes and state-changing commands are blocked. Ask about consequential ambiguities with ask_user. Finish with a numbered plan under a line `Plan:`: ordered steps that name the files and the check for each step. Do not start implementing.';

const implementPrompt =
  'Plan mode is off. Implement the approved plan above step by step and run the checks it names.';

function lastAssistantText(ctx: ExtensionContext): string {
  const entries = ctx.sessionManager.getBranch();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type === 'message' && entry.message.role === 'assistant') {
      return entry.message.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('\n');
    }
  }
  return '';
}

// Undefined when plan mode was never used on this branch.
function savedState(ctx: ExtensionContext): boolean | undefined {
  const entries = ctx.sessionManager.getBranch();
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type === 'custom' && entry.customType === entryType) {
      return isRecord(entry.data) && entry.data['enabled'] === true;
    }
  }
  return undefined;
}

function blockReason(toolName: string, input: unknown): string | undefined {
  if (isFileMutationTool(toolName)) {
    return 'Plan mode is on. Do not change files; finish the plan.';
  }
  if (!isRecord(input)) {
    return undefined;
  }
  const command = input['command'];
  if (
    (toolName === 'bash' ||
      (toolName === 'jobs' && input['action'] === 'start')) &&
    (typeof command !== 'string' || !isReadOnlyCommand(command))
  ) {
    return 'Plan mode allows only read-only commands.';
  }
  const writers = input['writers'];
  if (
    toolName === 'subagent' &&
    ((Array.isArray(writers) && writers.length > 0) ||
      input['writer'] !== undefined)
  ) {
    return 'Plan mode does not start background writers.';
  }
  if (toolName === 'code' && input['action'] === 'rename') {
    return 'Plan mode does not rename symbols.';
  }
  return undefined;
}

export default function planMode(pi: ExtensionAPI, build?: string) {
  let enabled = false;
  let savedTools: Array<string> | undefined;

  function enter(ctx: ExtensionContext, persist = true) {
    savedTools ??= pi.getActiveTools();
    pi.setActiveTools(
      pi.getActiveTools().filter((name) => !isFileMutationTool(name)),
    );
    enabled = true;
    ctx.ui.setStatus('plan-mode', 'plan mode');
    if (persist) {
      pi.appendEntry(entryType, { enabled: true });
    }
  }
  // Pi restores active tools from the transcript after a resume or tree
  // navigation, so tools saved then may already lack the file tools.
  function exit(ctx: ExtensionContext, persist = true) {
    const before = savedTools?.some(isFileMutationTool)
      ? savedTools
      : pi
          .getAllTools()
          .map(({ name }) => name)
          .filter(isFileMutationTool);
    pi.setActiveTools([...new Set([...pi.getActiveTools(), ...before])]);
    savedTools = undefined;
    enabled = false;
    ctx.ui.setStatus('plan-mode', undefined);
    if (persist) {
      pi.appendEntry(entryType, { enabled: false });
    }
  }
  function sync(ctx: ExtensionContext) {
    const state = savedState(ctx);
    if (state) {
      enter(ctx, false);
    } else if (state === false || enabled) {
      exit(ctx, false);
    }
  }

  pi.on('session_start', (_event, ctx) => {
    enabled = false;
    savedTools = undefined;
    sync(ctx);
  });
  pi.on('session_tree', (_event, ctx) => sync(ctx));

  pi.registerCommand('plan-mode', {
    description: 'Toggle read-only planning: /plan-mode [on|off]',
    getArgumentCompletions: (prefix) =>
      ['on', 'off'].flatMap((value) =>
        value.startsWith(prefix) ? [{ value, label: value }] : [],
      ),
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui' || !ctx.hasUI || !ctx.isIdle()) {
        ctx.ui.notify(
          'Use this command in an idle interactive session.',
          'warning',
        );
        return;
      }
      const mode = args.trim();
      if (mode !== '' && mode !== 'on' && mode !== 'off') {
        ctx.ui.notify('Usage: /plan-mode [on|off]', 'warning');
        return;
      }
      const target = mode === '' ? !enabled : mode === 'on';
      if (target && !enabled) {
        enter(ctx);
      } else if (!target && enabled) {
        exit(ctx);
      }
      ctx.ui.notify(
        target ? 'Plan mode on. File changes are blocked.' : 'Plan mode off.',
        'info',
      );
    },
  });

  pi.on('tool_call', (event) => {
    if (!enabled) {
      return undefined;
    }
    const reason = blockReason(event.toolName, event.input);
    return reason ? { block: true, reason } : undefined;
  });

  // Plan instructions are added per prompt instead of removed from earlier
  // context, so the prompt cache stays valid after plan mode ends.
  pi.on('before_agent_start', (event) => {
    if (!enabled || event.messageType !== 'user') {
      return undefined;
    }
    return {
      message: { customType: entryType, content: planPrompt, display: false },
    };
  });

  pi.on('agent_settled', async (event, ctx) => {
    if (
      !enabled ||
      event.aborted ||
      ctx.mode !== 'tui' ||
      ctx.hasPendingMessages() ||
      !/^\s*Plan:/mu.test(lastAssistantText(ctx))
    ) {
      return;
    }
    const current = ctx.model && `${ctx.model.provider}/${ctx.model.id}`;
    const offerBuild =
      build !== undefined &&
      current !== build &&
      ctx.model?.provider !== 'agent';
    const options = [
      'Implement the plan',
      ...(offerBuild ? [`Implement with ${build}`] : []),
      'Keep planning',
    ];
    const index = await queueUserDialog(ctx, () =>
      chooseOptionIndex(ctx, 'Plan ready', options),
    );
    if (index === undefined || index === options.length - 1) {
      return;
    }
    exit(ctx);
    if (offerBuild && index === 1) {
      const model = findModel(ctx, build);
      if (!model || !(await pi.setModel(model))) {
        warn(
          ctx,
          `Could not switch to ${build}; continuing with the current model.`,
        );
      }
    }
    pi.sendUserMessage(implementPrompt);
  });
}
