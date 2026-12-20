import type { Theme } from '@earendil-works/pi-coding-agent';
import { colorToOklch, oklchColor, visibleWidth } from '@earendil-works/pi-tui';

import { glyphs, usageLevels } from './tokens.ts';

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

export type Status =
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'incomplete';

function busyGlyph(at: number | undefined): string {
  const g = glyphs();
  if (at === undefined || !Number.isFinite(at) || at < 0) {
    return g.busy;
  }
  return g.busyFrames[Math.floor(at / 1000) % g.busyFrames.length] ?? g.busy;
}

export function statusMark(theme: Theme, status: Status, at?: number): string {
  const g = glyphs();
  switch (status) {
    case 'running':
      return theme.fg('warning', busyGlyph(at));
    case 'done':
      return theme.fg('success', g.check);
    case 'failed':
      return theme.fg('error', g.cross);
    case 'cancelled':
      return theme.fg('muted', g.cancelled);
    case 'skipped':
      return theme.fg('muted', g.skipped);
    case 'incomplete':
      return theme.fg('warning', g.incomplete);
  }
}

export function outcomeStatus(outcome: string): Status {
  switch (outcome) {
    case 'running':
      return 'running';
    case 'ok':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    case 'not_executed':
      return 'skipped';
    case 'incomplete':
      return 'incomplete';
    default:
      return 'failed';
  }
}

export function usageTone(percent: number | undefined): Tone {
  if (percent === undefined || !Number.isFinite(percent)) {
    return 'muted';
  }
  if (percent >= usageLevels.error) {
    return 'error';
  }
  return percent >= usageLevels.warning ? 'warning' : 'success';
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
