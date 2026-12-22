import { Type } from 'typebox';
import { Check } from 'typebox/value';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { SavedMemory } from './store.ts';

/** Custom entries and messages that hold session memories and recalled lines. */
export const sessionKey = 'agent.memory';
/** Custom entries that include or dismiss a memory on a branch. */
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

// SQLite can reuse a deleted row id. Never apply a selection to a replacement.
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

/** Collects the recalled lines the model still sees, so compaction makes them eligible again. */
export function linesInContext(ctx: ExtensionContext): ReadonlySet<string> {
  return new Set(
    ctx.sessionManager
      .buildContextEntries()
      .flatMap((entry) =>
        entry.type === 'custom_message' &&
        entry.customType === sessionKey &&
        typeof entry.content === 'string'
          ? entry.content.split('\n')
          : [],
      ),
  );
}

/** Writes a memory the way the model sees it. */
export function memoryLine(
  { scope, id, text }: Entry,
  mask: (text: string) => string,
) {
  return JSON.stringify({ scope, id, text: mask(text) });
}
