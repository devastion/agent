import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import { messageKey } from './transcript.ts';
import type { Message, PartialTool } from './transcript.ts';

export function installLiveTranscript(pi: ExtensionAPI, refresh: () => void) {
  const live = new Map<string, Message>();
  const tools = new Map<string, PartialTool>();
  const turnTimes = new Map<string, number>();
  let turnStartedAt: number | undefined;
  function clearLive() {
    live.clear();
    tools.clear();
  }

  pi.on('message_update', ({ message }, ctx) => {
    if (ctx.mode === 'tui') {
      const key = messageKey(message);
      live.set(key, message);
      refresh();
    }
  });
  pi.on('message_end', ({ message }, ctx) => {
    if (ctx.mode === 'tui') {
      const key = messageKey(message);
      const hadPartialTool =
        message.role === 'toolResult' && tools.delete(message.toolCallId);
      if (live.has(key) || hadPartialTool) {
        live.set(key, message);
      }
      refresh();
    }
  });
  pi.on(
    'tool_execution_start',
    ({ toolCallId, toolName, parentToolCallId }, ctx) => {
      if (ctx.mode === 'tui' && !parentToolCallId) {
        tools.set(toolCallId, {
          id: toolCallId,
          name: toolName,
          result: undefined,
        });
        refresh();
      }
    },
  );
  pi.on(
    'tool_execution_update',
    ({ toolCallId, toolName, partialResult, parentToolCallId }, ctx) => {
      if (ctx.mode === 'tui' && !parentToolCallId) {
        const result: unknown = partialResult;
        tools.set(toolCallId, { id: toolCallId, name: toolName, result });
        refresh();
      }
    },
  );
  pi.on('turn_start', ({ timestamp }) => {
    turnStartedAt = timestamp;
  });
  pi.on('turn_end', ({ message }) => {
    if (turnStartedAt !== undefined && message.role === 'assistant') {
      turnTimes.set(messageKey(message), Date.now() - turnStartedAt);
    }
  });
  pi.on('agent_end', () => {
    clearLive();
    refresh();
  });
  function resetLive() {
    clearLive();
    turnTimes.clear();
    turnStartedAt = undefined;
  }
  pi.on('session_shutdown', resetLive);
  return { live, tools, turnTimes, resetLive };
}
