import type { Theme } from '@earendil-works/pi-coding-agent';
import { colorToOklch, oklchColor, visibleWidth } from '@earendil-works/pi-tui';

import { usageThresholds } from './glyphs-and-thresholds.ts';

export type Tone =
  | 'accent'
  | 'success'
  | 'warning'
  | 'error'
  | 'muted'
  | 'dim'
  | 'text';

export interface Styles {
  tone: (tone: Tone, text: string) => string;

  title: (text: string, tone?: Tone) => string;

  strong: (text: string) => string;

  accent: (text: string) => string;

  meta: (text: string) => string;

  chrome: (text: string) => string;
}

export function styles(theme: Theme): Styles {
  return {
    tone: (tone, text) => theme.fg(tone, text),

    title: (text, tone = 'accent') =>
      theme.style(text, { fg: tone, bold: true }),
    strong: (text) => theme.style(text, { bold: true }),
    accent: (text) => theme.fg('accent', text),
    meta: (text) => theme.fg('muted', text),
    chrome: (text) => theme.fg('dim', text),
  };
}

export function usageTone(percent: number | undefined): Tone {
  if (percent === undefined || !Number.isFinite(percent)) {
    return 'muted';
  }
  if (percent >= usageThresholds.error) {
    return 'error';
  }
  return percent >= usageThresholds.warning ? 'warning' : 'success';
}

const sweep = 110;

const gradientChroma = 0.13;

const greyChroma = 0.02;

export function gradient(theme: Theme, line: string): string {
  const { l, c, h } = colorToOklch(theme.colors.accent);
  const chroma = c < greyChroma ? c : Math.max(c, gradientChroma);
  const last = Math.max(1, visibleWidth(line) - 1);
  let column = 0;
  let output = '';
  for (const character of line) {
    const cells = visibleWidth(character);
    if (character.trim() === '') {
      output += character;
    } else {
      const hue = h - sweep * (1 - Math.min(1, column / last));
      output += theme.style(character, { fg: oklchColor(l, chroma, hue) });
    }
    column += cells;
  }
  return output;
}
