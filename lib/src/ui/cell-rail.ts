import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import { cleanText } from './display-label.ts';
import { glyphs } from './tokens.ts';

export type RailButton = { label: string; key: string };

/** Replaces code fences with rules and puts a badge on the last line. */
export function decorateCells(
  lines: ReadonlyArray<string>,
  /** The same lines without styling. */
  plain: ReadonlyArray<string>,
  width: number,
  badge: string | undefined,
) {
  const decorated = lines.map((line, i) => {
    if (!/^\s*```[\w.+-]*\s*$/u.test(plain[i] ?? '')) {
      return line;
    }
    const { rule } = glyphs();
    const fence = line.replace(/```([\w.+-]*)/u, (_, language: string) =>
      language
        ? `${rule.repeat(2)} ${language} ${rule.repeat(2)}`
        : rule.repeat(20),
    );
    return truncateToWidth(fence, width, '');
  });
  const last = decorated.at(-1) ?? '';
  const badgeWidth = badge ? visibleWidth(badge) : 0;
  if (badge && badgeWidth <= width) {
    const badgeColumn = width - badgeWidth;
    if (visibleWidth(cleanText(last).trimEnd()) < badgeColumn) {
      const prefix = sliceByColumn(last, 0, badgeColumn);
      decorated[decorated.length - 1] =
        prefix +
        ' '.repeat(Math.max(0, badgeColumn - visibleWidth(prefix))) +
        badge;
    } else {
      decorated.push(' '.repeat(badgeColumn) + badge);
    }
  }
  return decorated;
}

/** Puts buttons at the end of a line, dropping the middle ones that don't fit. */
export function cellRail(
  line: string,
  width: number,
  buttons: ReadonlyArray<RailButton>,
  paint: (text: string) => string,
) {
  const space = width - visibleWidth(cleanText(line).trimEnd()) - 1;
  const choices = [...buttons];
  const size = () =>
    choices.reduce((n, item) => n + visibleWidth(item.label) + 3, 0);
  while (choices.length > 1 && size() > space) {
    choices.splice(choices.length - 2, 1);
  }
  if (size() > space) {
    return undefined;
  }
  const start = width - size();
  const hits: Array<{ key: string; start: number; end: number }> = [];
  let x = start;
  let rail = '';
  for (const { label, key } of choices) {
    const text = `[${label}]`;
    const end = x + visibleWidth(text);
    hits.push({ key, start: x, end });
    rail += paint(text) + ' ';
    x = end + 1;
  }
  const prefix = sliceByColumn(line, 0, start);
  return {
    line: prefix + ' '.repeat(Math.max(0, start - visibleWidth(prefix))) + rail,
    buttons: hits,
  };
}
