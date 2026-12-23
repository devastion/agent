import { Type } from 'typebox';
import { Check } from 'typebox/value';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { SavedMemory } from './sqlite-store.ts';

export const sessionKey = 'agent.memory';

const sessionRecord = Type.Object({
  id: Type.String(),
  text: Type.Union([Type.String(), Type.Null()]),
});
export const selectionKey = 'agent.memory.selection';
const selectionRecord = Type.Object({
  key: Type.String(),
  state: Type.Union([Type.Literal('included'), Type.Literal('dismissed')]),
});
type SessionMemory = { id: string; scope: 'session'; text: string };
export type Entry = SessionMemory | SavedMemory;

export function memoryKey(item: Entry) {
  return item.scope === 'session'
    ? item.id
    : `${item.scope}:${item.id}:${item.createdAt}`;
}

export function sessionMemories(ctx: ExtensionContext) {
  const items = new Map<string, SessionMemory>();
  for (const entry of ctx.sessionManager.getBranch()) {
    if (
      entry.type !== 'custom' ||
      entry.customType !== sessionKey ||
      !Check(sessionRecord, entry.data)
    ) {
      continue;
    }
    const { id, text } = entry.data;
    if (text === null) {
      items.delete(id);
    } else {
      items.set(id, { id, text, scope: 'session' });
    }
  }
  return [...items.values()];
}

export function selections(ctx: ExtensionContext) {
  const states = new Map<string, 'included' | 'dismissed'>();
  for (const entry of ctx.sessionManager.getBranch()) {
    if (
      entry.type === 'custom' &&
      entry.customType === selectionKey &&
      Check(selectionRecord, entry.data)
    ) {
      states.set(entry.data.key, entry.data.state);
    }
  }
  return states;
}

const recalledMemory = Type.Object({
  scope: Type.String(),
  id: Type.Union([Type.Number(), Type.String()]),
  text: Type.String(),
});

export function linesInContext(ctx: ExtensionContext): ReadonlySet<string> {
  const latest = new Map<string, string>();
  for (const entry of ctx.sessionManager.buildContextEntries()) {
    if (
      entry.type !== 'custom_message' ||
      entry.customType !== sessionKey ||
      typeof entry.content !== 'string'
    ) {
      continue;
    }
    for (const line of entry.content.split('\n')) {
      if (!line.startsWith('{')) {
        continue;
      }
      try {
        const memory: unknown = JSON.parse(line);
        if (Check(recalledMemory, memory)) {
          latest.set(`${memory.scope}:${memory.id}`, line);
        }
      } catch {
        // Ignore incomplete or older recall entries.
      }
    }
  }
  return new Set(latest.values());
}

export function memoryLine(
  { scope, id, text }: Entry,
  mask: (text: string) => string,
) {
  return JSON.stringify({ scope, id, text: mask(text) });
}
