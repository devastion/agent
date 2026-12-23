import type { TextEdit } from 'vscode-languageserver-protocol/node';

export interface Replacement {
  readonly oldText: string;
  readonly newText: string;
}

export function applyEdits(
  text: string,
  edits: ReadonlyArray<TextEdit>,
  symbol: string,
): string {
  const starts = [0];
  const ends: Array<number> = [];
  for (const match of text.matchAll(/\r\n|[\r\n]/gu)) {
    ends.push(match.index);
    starts.push(match.index + match[0].length);
  }
  ends.push(text.length);
  const offset = ({ line, character }: TextEdit['range']['start']) => {
    const start = starts[line];
    const end = ends[line];
    if (
      start === undefined ||
      end === undefined ||
      !Number.isInteger(line) ||
      !Number.isInteger(character) ||
      character < 0 ||
      start + character > end
    ) {
      throw new Error(
        'The language server returned an invalid rename position.',
      );
    }
    return start + character;
  };
  const replacements = edits
    .map(({ range, newText }) => ({
      start: offset(range.start),
      end: offset(range.end),
      newText,
    }))
    .sort((a, b) => b.start - a.start);
  let result = text;
  let boundary = text.length;
  for (const { start, end, newText } of replacements) {
    if (end <= start || end > boundary) {
      throw new Error(
        'The language server returned invalid or overlapping rename ranges.',
      );
    }
    if (text.slice(start, end) !== symbol) {
      throw new Error(
        'The rename ranges no longer match the symbol. Try again.',
      );
    }
    result = result.slice(0, start) + newText + result.slice(end);
    boundary = start;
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
