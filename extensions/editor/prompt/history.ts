import { matchesKey } from '@earendil-works/pi-tui';
import type { PromptEditor } from './pi-adapter.ts';

type Host = PromptEditor['host'];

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

export function recalledPrompt(host: Host, previous: number, data: string) {
  return (
    previous !== host.historyIndex &&
    (previous === -1 ||
      host.historyIndex !== -1 ||
      matchesKey(data, 'down') ||
      matchesKey(data, 'ctrl+n'))
  );
}
