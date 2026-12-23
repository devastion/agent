import { askUser, sanitizeTerminalText, displayLabel } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';

const status = 'followup';
const maximumChoices = 8;

type SessionMessage = Extract<SessionEntry, { type: 'message' }>['message'];

function assistantText(message: SessionMessage) {
  if (message.role !== 'assistant' || message.stopReason !== 'stop') {
    return '';
  }
  return sanitizeTerminalText(
    message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n'),
  );
}

function suggestions(text: string) {
  const lines = text.split('\n');
  const choices: Array<string> = [];
  let collecting = false;
  let code = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (/^\s*(```|~~~)/u.test(raw)) {
      code = !code;
      continue;
    }
    if (code) {
      continue;
    }
    if (
      /^#{1,6}\s+.*(?:next steps|suggested next|follow[- ]?ups?)/iu.test(line)
    ) {
      collecting = true;
      continue;
    }
    if (
      /^(?:\*{1,2}|_{1,2})?(?:suggested )?next steps(?:\*{1,2}|_{1,2})?:?\s*$/iu.test(
        line,
      ) ||
      /^follow[- ]?ups?:\s*$/iu.test(line)
    ) {
      collecting = true;
      continue;
    }
    if (!collecting) {
      continue;
    }
    if (!line) {
      if (choices.length) {
        break;
      }
      continue;
    }
    const item = /^(?:[-*+]\s+|\d+[.)]\s+)(\S(?:.*\S)?)\s*$/u.exec(line);
    if (!item) {
      if (/^(?:#{1,6}\s+|[-*_]{3,}$)/u.test(line)) {
        if (choices.length) {
          break;
        }
        continue;
      }
      if (choices.length) {
        break;
      }
      collecting = false;
      continue;
    }
    const choice = displayLabel(item[1] ?? '').trim();
    if (
      choice &&
      choice.length <= 240 &&
      !/[\r\n]/u.test(choice) &&
      !/^(?:\/|!|```|~~~)/u.test(choice)
    ) {
      choices.push(choice);
      if (choices.length === maximumChoices) {
        break;
      }
    }
  }
  return [...new Set(choices)];
}

export function lastFollowups(branch: Array<SessionEntry>): Array<string> {
  const messages = branch
    .values()
    .filter((entry) => entry.type === 'message')
    .map((entry) => entry.message)
    .toArray();
  const latestUser = messages.findLastIndex(
    (message) => message.role === 'user',
  );
  const latestAssistant = messages.findLastIndex(
    (message) => message.role === 'assistant',
  );
  const reply = messages[latestAssistant];
  return latestAssistant >= latestUser && reply
    ? suggestions(assistantText(reply))
    : [];
}

async function chooseSteps(
  context: ExtensionContext,
  choices: Array<string>,
  signal: AbortSignal,
) {
  const options = choices.map((label, index) => ({ id: String(index), label }));
  const result = await askUser(
    context,
    [
      {
        id: 'steps',
        kind: 'multiple',
        prompt:
          'Mark steps with Space, then choose Continue to review the draft.',
        options,
      },
    ],
    signal,
  );
  const answer = result.status === 'submitted' && result.answers[0];
  if (!answer || answer.kind !== 'answered') {
    return [];
  }
  return options
    .values()
    .filter(({ id }) =>
      answer.values.some(
        (value) => value.kind === 'option' && value.optionId === id,
      ),
    )
    .map(({ label }) => label)
    .toArray();
}

export default function followup(pi: ExtensionAPI) {
  let available: Array<string> = [];
  let revision = 0;
  let picker: AbortController | undefined;
  const clear = (context?: ExtensionContext) => {
    revision++;
    picker?.abort();
    picker = undefined;
    available = [];
    if (context?.mode === 'tui' && context.hasUI) {
      context.ui.setStatus(status, undefined);
    }
  };
  pi.on('agent_start', (_event, context) => clear(context));
  pi.on('session_tree', (_event, context) => {
    clear(context);
    offer(context);
  });
  pi.on('session_shutdown', (_event, context) => clear(context));
  function offer(context: ExtensionContext) {
    if (context.mode !== 'tui' || !context.hasUI) {
      return;
    }
    available = lastFollowups(context.sessionManager.getBranch());
    context.ui.setStatus(
      status,
      available.length ? `/followup (${available.length})` : undefined,
    );
  }

  pi.on('session_start', (_event, context) => offer(context));
  pi.on('agent_settled', (event, context) => {
    if (event.aborted || context.hasPendingMessages()) {
      clear();
      return;
    }
    offer(context);
  });
  pi.registerCommand('followup', {
    description:
      'Draft a suggested next step, or use /followup multi to choose several',
    getArgumentCompletions: (prefix) =>
      'multi'.startsWith(prefix) ? [{ value: 'multi', label: 'multi' }] : null,
    handler: async (args, context) => {
      const mode = args.trim();
      if (mode && mode !== 'multi') {
        context.ui.notify('Usage: /followup [multi]', 'warning');
        return;
      }
      if (
        context.mode !== 'tui' ||
        !context.hasUI ||
        !context.isIdle() ||
        picker ||
        !available.length ||
        context.ui.getEditorText().trim()
      ) {
        return;
      }
      const version = revision;
      const choices = available;
      const controller = new AbortController();
      picker = controller;
      const signal = AbortSignal.any([
        controller.signal,
        ...[context.signal].filter((source) => source !== undefined),
      ]);
      let selected: Array<string>;
      try {
        if (mode === 'multi') {
          selected = await chooseSteps(context, choices, signal);
        } else {
          const choice = await context.ui.select('Follow-up', choices, {
            signal,
          });
          selected = choice && choices.includes(choice) ? [choice] : [];
        }
      } catch (error) {
        if (!signal.aborted) {
          throw error;
        }
        return;
      } finally {
        if (picker === controller) {
          picker = undefined;
        }
      }
      if (
        !selected.length ||
        signal.aborted ||
        revision !== version ||
        !context.isIdle() ||
        context.ui.getEditorText().trim()
      ) {
        return;
      }
      context.ui.setEditorText(
        selected.length === 1
          ? (selected[0] ?? '')
          : selected.map((step) => '- ' + step).join('\n'),
      );
      available = [];
      revision++;
      context.ui.setStatus(status, undefined);
    },
  });
}
