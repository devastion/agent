import {
  wrapTextWithAnsi,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
  stripTerminalSequences,
} from '@earendil-works/pi-tui';

import { glyphs } from './glyphs-and-thresholds.ts';

export function fit(text: string, width: number): string {
  return truncateToWidth(
    text.replaceAll(/[\r\n\t]+/g, ' '),
    Math.max(0, Math.floor(width)),
    glyphs().ellipsis,
  );
}

const closeStyles = '\u001b[0m';
const closeLink = '\u001b]8;;\u001b\\';

export function sliceCells(
  line: string,
  start: number,
  length: number,
  strict = false,
): string {
  const text = sliceByColumn(line, start, length, strict);
  if (!text.includes('\u001b')) {
    return text;
  }
  return text + closeStyles + (text.includes('\u001b]8;') ? closeLink : '');
}

const segmenter = new Intl.Segmenter();

export function hardWrap(line: string, width: number): Array<string> {
  const size = Math.max(0, Math.floor(width));
  if (visibleWidth(line) <= size) {
    return [line];
  }
  if (size === 0) {
    return [''];
  }
  const plain = stripTerminalSequences(line);
  const rows: Array<string> = [];
  let start = 0;
  let index = 0;
  let column = 0;
  let columns = 0;
  function row(end: number) {
    return plain === line
      ? line.slice(index, end)
      : sliceCells(line, start, columns, true);
  }
  for (const { index: at, segment } of segmenter.segment(plain)) {
    const cells = visibleWidth(segment);
    if (columns && columns + cells > size) {
      rows.push(row(at));
      start = column;
      index = at;
      columns = 0;
    }
    column += cells;
    if (cells > size) {
      rows.push('');
      start = column;
      index = at + segment.length;
    } else {
      columns += cells;
    }
  }
  if (index < plain.length) {
    rows.push(row(plain.length));
  }
  return rows;
}

export function pad(text: string, width: number): string {
  const size = Math.max(0, Math.floor(width));
  const line = fit(text, size);
  return line + ' '.repeat(Math.max(0, size - visibleWidth(line)));
}

export function center(text: string, width: number, fill = false): string {
  const line = fit(text, width);
  const space = Math.max(0, Math.floor(width) - visibleWidth(line));
  const left = Math.floor(space / 2);
  return ' '.repeat(left) + line + (fill ? ' '.repeat(space - left) : '');
}

export function spread(left: string, right: string, width: number): string {
  const size = Math.max(0, Math.floor(width));
  const gap = size - visibleWidth(left) - visibleWidth(right);
  return gap >= 0 ? left + ' '.repeat(gap) + right : pad(left, size);
}

export function truncateMiddle(text: string, width: number): string {
  const size = visibleWidth(text);
  const room = Math.max(0, Math.floor(width));
  if (size <= room) {
    return text;
  }
  const { ellipsis } = glyphs();
  const mark = visibleWidth(ellipsis);
  if (room <= mark) {
    return fit(text, room);
  }
  const tail = Math.floor((room - mark) / 2);
  return (
    sliceCells(text, 0, room - tail - mark, true) +
    ellipsis +
    sliceCells(text, size - tail, tail, true)
  );
}

export interface Segment {
  text: string;

  compact?: string;

  priority?: number;
}

export function joinFitting(
  segments: ReadonlyArray<Segment>,
  width: number,
  separator: string,
): string {
  const parts = segments.map(({ text, compact, priority = 0 }, index) => ({
    text: text.replaceAll(/[\r\n\t]+/g, ' '),
    compact: compact?.replaceAll(/[\r\n\t]+/g, ' '),
    priority,
    index,
  }));
  const lowestFirst = parts.toSorted(
    (a, b) => a.priority - b.priority || b.index - a.index,
  );
  const line = () =>
    parts.flatMap(({ text }) => (text ? [text] : [])).join(separator);
  const fits = () => visibleWidth(line()) <= width;
  for (const part of lowestFirst) {
    if (fits()) {
      break;
    }
    if (
      part.compact !== undefined &&
      visibleWidth(part.compact) < visibleWidth(part.text)
    ) {
      part.text = part.compact;
    }
  }
  const kept = () => parts.filter(({ text }) => text).length;
  for (const part of lowestFirst) {
    if (fits() || kept() <= 1) {
      break;
    }
    part.text = '';
  }
  return fit(line(), width);
}

export function splitColumnWidths(
  width: number,
  ratio: number,
  gap: number,
): readonly [left: number, right: number] {
  const room = Math.max(0, Math.floor(width) - gap);
  const left = Math.floor(room * ratio);
  return [left, room - left];
}

export interface Column {
  lines: ReadonlyArray<string>;
  width: number;
}

export function columns(
  parts: ReadonlyArray<Column>,
  separator: string,
  rows = Math.max(0, ...parts.map(({ lines }) => lines.length)),
): Array<string> {
  return Array.from({ length: rows }, (_, row) =>
    parts
      .map(({ lines, width }) => pad(lines[row] ?? '', width))
      .join(separator),
  );
}

export function wrapLines(text: string, width: number) {
  return wrapTextWithAnsi(text, width).flatMap((line) => hardWrap(line, width));
}
