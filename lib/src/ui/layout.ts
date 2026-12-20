import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';

import { glyphs } from './tokens.ts';

export function fit(text: string, width: number): string {
  return truncateToWidth(
    text.replaceAll(/[\r\n\t]+/g, ' '),
    Math.max(0, Math.floor(width)),
    glyphs().ellipsis,
  );
}

const closeStyles = '\u001b[22;23;24;27;29;39m';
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
  if (visibleWidth(line) <= width) {
    return [line];
  }
  const rows: Array<string> = [];
  let start = 0;
  let columns = 0;
  for (const { index, segment } of segmenter.segment(line)) {
    const size = visibleWidth(segment);
    if (columns && columns + size > width) {
      rows.push(line.slice(start, index));
      start = index;
      columns = 0;
    }
    columns += size;
  }
  rows.push(line.slice(start));
  return rows.map((row) => truncateToWidth(row, width, ''));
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

export function middle(text: string, width: number): string {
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
  return line();
}

export function split(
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
