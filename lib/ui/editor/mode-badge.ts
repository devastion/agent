import type { Theme } from '@earendil-works/pi-coding-agent';

import { styles } from '../text-styles.ts';
import type { Tone } from '../text-styles.ts';

function modeTone(mode: string): Tone {
  if (mode === 'INSERT' || mode === 'SEARCH') {
    return 'accent';
  }
  return mode === 'NORMAL' ? 'muted' : 'warning';
}

export function modeBadge(theme: Theme, mode: string): string {
  return styles(theme).title(mode, modeTone(mode));
}

export function promptLabel(
  theme: Theme,
  mode: string,
  query: string | undefined,
): string {
  return query === undefined
    ? modeBadge(theme, mode)
    : styles(theme).accent(query);
}
