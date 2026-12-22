import { cleanText, displayLabel } from '@devastion/lib/ui';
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
  return cleanText(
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
  pi.on('session_tree', (_event, context) => clear(context));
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
  // A resumed session can end with suggestions that are still useful.
  pi.on('session_start', (_event, context) => offer(context));
  pi.on('agent_settled', (event, context) => {
    if (event.aborted || context.hasPendingMessages()) {
      clear();
      return;
    }
    offer(context);
  });
  pi.registerCommand('followup', {
    description: 'Choose a suggested next step and put it in the editor',
    handler: async (_args, context) => {
      if (
        context.mode !== 'tui' ||
        !context.hasUI ||
        !context.isIdle() ||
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
      const release = context.ui.onTerminalInput((key) => {
        if (key !== '\u001b') {
          return undefined;
        }
        controller.abort();
        return { consume: true };
      });
      let selected: string | undefined;
      try {
        selected = await context.ui.select('Follow-up', choices, { signal });
      } catch (error) {
        if (!signal.aborted) {
          throw error;
        }
        return;
      } finally {
        release();
        if (picker === controller) {
          picker = undefined;
        }
      }
      if (
        selected === undefined ||
        revision !== version ||
        !context.isIdle() ||
        !choices.includes(selected) ||
        context.ui.getEditorText().trim()
      ) {
        return;
      }
      const offer = displayLabel(selected).trim();
      if (!offer || /^(?:\/|!|```|~~~)/u.test(offer)) {
        return;
      }
      context.ui.setEditorText(offer);
      available = [];
      revision++;
      context.ui.setStatus(status, undefined);
    },
  });
}
