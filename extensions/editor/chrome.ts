import type { Theme } from '@earendil-works/pi-coding-agent';

import { styles } from '@devastion/lib/ui';
import type { Tone } from '@devastion/lib/ui';
import { glyphs } from '@devastion/lib/ui';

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
  hint: string,
): string {
  const s = styles(theme);
  const { dot } = glyphs();
  const state = query === undefined ? modeBadge(theme, mode) : s.accent(query);

  return hint
    ? `${state}${s.chrome(` ${dot} `)}${s.meta(hint.replaceAll('·', dot))}`
    : state;
}
