import { matchesKey } from '@earendil-works/pi-tui';
import type { PromptEditor } from './adapter.ts';

type Host = PromptEditor['host'];

/** Moves through sent prompts and returns whether the draft changed. */
export function browseHistory(host: Host, direction: -1 | 1, count: number) {
  host.cancelAutocomplete();
  const start = host.historyIndex;
  for (let i = 0; i < count; i++) {
    const before = host.historyIndex;
    host.navigateHistory(direction);
    if (host.historyIndex === before) {
      break;
    }
  }
  return host.historyIndex !== start;
}

/** Tells whether a key replaced the draft with another prompt from history. */
export function recalledPrompt(host: Host, previous: number, data: string) {
  return (
    previous !== host.historyIndex &&
    (previous === -1 ||
      host.historyIndex !== -1 ||
      matchesKey(data, 'down') ||
      matchesKey(data, 'ctrl+n'))
  );
}
