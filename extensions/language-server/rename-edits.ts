import type { TextEdit } from 'vscode-languageserver-protocol/node';

export interface Replacement {
  readonly oldText: string;
  readonly newText: string;
}

export function applyEdits(
  text: string,
  edits: ReadonlyArray<TextEdit>,
): string {
  const starts = [0];
  for (const { index } of text.matchAll(/\n/gu)) {
    starts.push(index + 1);
  }
  const offset = ({ line, character }: TextEdit['range']['start']) =>
    Math.min((starts[line] ?? text.length) + character, text.length);
  let result = text;

  for (const { range, newText } of edits.toSorted(
    (a, b) => offset(b.range.start) - offset(a.range.start),
  )) {
    result =
      result.slice(0, offset(range.start)) +
      newText +
      result.slice(offset(range.end));
  }
  return result;
}

function fold(lines: ReadonlyArray<string>): string {
  return lines
    .join('\n')
    .normalize('NFKC')
    .replaceAll(/[^\S\n]+$/gmu, '')
    .replaceAll(/[\u2018-\u201F]/gu, '"')
    .replaceAll("'", '"')
    .replaceAll(/[\u2010-\u2015\u2212]/gu, '-');
}

export function uniqueReplacements(
  before: string,
  after: string,
): ReadonlyArray<Replacement> {
  const oldLines = before.replaceAll('\r\n', '\n').split('\n');
  const newLines = after.replaceAll('\r\n', '\n').split('\n');
  if (oldLines.length !== newLines.length) {
    throw new Error('The rename would add or remove lines.');
  }
  const folded = fold(oldLines);
  const isUnique = (start: number, end: number) => {
    const wanted = fold(oldLines.slice(start, end));
    const first = folded.indexOf(wanted);
    return wanted.trim() !== '' && folded.indexOf(wanted, first + 1) === -1;
  };
  const blocks: Array<{ start: number; end: number }> = [];
  for (const [index, line] of oldLines.entries()) {
    if (line === newLines[index]) {
      continue;
    }
    let start = index;
    let end = index + 1;
    while (!isUnique(start, end) && (start > 0 || end < oldLines.length)) {
      start = Math.max(0, start - 1);
      end = Math.min(oldLines.length, end + 1);
    }
    let last = blocks.at(-1);
    while (last && start < last.end) {
      start = Math.min(start, last.start);
      end = Math.max(end, last.end);
      blocks.pop();
      last = blocks.at(-1);
    }
    blocks.push({ start, end });
  }
  return blocks.map(({ start, end }) => ({
    oldText: oldLines.slice(start, end).join('\n'),
    newText: newLines.slice(start, end).join('\n'),
  }));
}
