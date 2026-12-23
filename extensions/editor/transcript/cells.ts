import { Marked } from '@earendil-works/pi-tui';
import type { Token, Tokens } from '@earendil-works/pi-tui';

import type { Span } from '../vim/text-buffer.ts';
import type { Anchor, Block } from './blocks.ts';

type FileRef = { path: string; line: number };
export type Cell = Span & {
  block: Block;
  text: string;
} & (
    | { kind: 'code'; language: string; inner: Span }
    | { kind: 'table'; rows: Array<Array<string>> }
    | { kind: 'file'; file: FileRef }
    | {
        kind:
          | 'paragraph'
          | 'heading'
          | 'list'
          | 'quote'
          | 'user'
          | 'assistant'
          | 'tool'
          | 'group';
      }
  );

const markdown = new Marked();
const cache = new WeakMap<Block, Array<Cell>>();
const reference =
  /(?:^|[\s`([{<])((?:[\w.@~+/-]+\/)?[\w.@+-]+):(\d{1,9})(?=$|[\s`):,.;\]}>])/gu;

function bodyStart(block: Block) {
  return block.label.length + Number(Boolean(block.text));
}

function references(
  block: Block,
  text: string,
  start: number,
  cells: Array<Cell>,
) {
  for (const match of text.matchAll(reference)) {
    const [, path, line] = match;
    if (
      !path ||
      !Number(line) ||
      (!path.includes('/') &&
        !path.includes('.') &&
        !/^[A-Z][\w-]*$/u.test(path))
    ) {
      continue;
    }
    const value = `${path}:${line}`;
    const end = start + match.index + match[0].length;
    cells.push({
      block,
      start: end - value.length,
      end,
      kind: 'file',
      text: value,
      file: { path, line: Number(line) },
    });
  }
}

function isCode(part: Token): part is Tokens.Code {
  return (
    part.type === 'code' &&
    typeof part.text === 'string' &&
    (part.lang === undefined || typeof part.lang === 'string')
  );
}

function isTable(part: Token): part is Tokens.Table {
  return (
    part.type === 'table' &&
    Array.isArray(part.header) &&
    Array.isArray(part.rows)
  );
}

function codeCell(
  block: Block,
  part: Tokens.Code,
  start: number,
  raw: string,
): Cell {
  const end = start + raw.length;
  const opening = /^[ \t>]*(?:[-+*] |\d+[.)] )?(`{3,}|~{3,})[^\n]*\n/u.exec(
    raw,
  );
  const inner = { start, end };
  if (opening?.[1]) {
    inner.start += opening[0].length;
    const last = raw.lastIndexOf('\n');
    const close = raw
      .slice(last + 1)
      .replace(/^[\s>]+/u, '')
      .trimEnd();
    if (close.startsWith(opening[1]) && /^(`+|~+)$/u.test(close)) {
      inner.end = Math.max(inner.start, start + last);
    }
  }
  const language = part.lang?.split(/[\s:{]/u)[0]?.toLowerCase() ?? '';
  return { block, kind: 'code', start, end, language, text: part.text, inner };
}

function parse(block: Block) {
  const cells: Array<Cell> = [];
  const { text } = block;
  const base = bodyStart(block);
  const kind =
    block.role ?? (block.tool ? 'tool' : block.group ? 'group' : undefined);
  if (!kind) {
    return cells;
  }
  cells.push({ block, kind, text, start: 0, end: base + text.length });
  if (block.tool) {
    references(block, text, base, cells);
    return cells;
  }
  if (!block.role) {
    return cells;
  }
  let cursor = 0;
  for (const token of markdown.lexer(text)) {
    const raw = token.raw.replace(/\n+$/u, '');
    if (!raw) {
      continue;
    }
    const offset = text.indexOf(raw, cursor);
    if (offset < 0) {
      continue;
    }
    cursor = offset + raw.length;
    const start = base + offset;
    const common = { block, text: raw, start, end: start + raw.length };
    if (isCode(token)) {
      cells.push(codeCell(block, token, start, raw));
    } else if (isTable(token)) {
      const rows = [token.header, ...token.rows].map((row) =>
        row.map((field) => field.text),
      );
      cells.push({ ...common, kind: 'table', rows });
    } else {
      const type =
        token.type === 'blockquote'
          ? 'quote'
          : token.type === 'list' || token.type === 'heading'
            ? token.type
            : 'paragraph';
      cells.push({ ...common, kind: type });
      if (type === 'list' || type === 'quote') {
        let from = 0;
        void markdown.walkTokens([token], (nested) => {
          if (!isCode(nested) || nested.codeBlockStyle === 'indented') {
            return;
          }
          const first = nested.raw.split('\n', 1)[0];
          if (!first) {
            return;
          }
          const at = raw.indexOf(first, from);
          if (at < 0) {
            return;
          }
          const line = raw.lastIndexOf('\n', at - 1) + 1;
          const count = nested.raw.trimEnd().split('\n').length;
          const source = raw.slice(line).split('\n', count).join('\n');
          cells.push(codeCell(block, nested, start + line, source));
          from = line + source.length;
        });
      }
      references(block, raw, start, cells);
    }
  }
  return cells;
}

export function cellsFor(block: Block) {
  let cells = cache.get(block);
  if (!cells) {
    cells = parse(block);
    cache.set(block, cells);
  }
  return cells;
}

export function currentCell(block: Block, offset: number, object?: string) {
  return cellsFor(block).findLast((cell) => {
    if (cell.start > offset || (cell.start !== 0 && cell.end <= offset)) {
      return false;
    }
    switch (object) {
      case 'c':
        return cell.kind === 'code';
      case 'a':
        return cell.kind === 'assistant';
      case 'u':
        return cell.kind === 'user';
      case 't':
        return cell.kind === 'tool';
      case 'p':
        return ['paragraph', 'list', 'heading', 'quote'].includes(cell.kind);
      default:
        return true;
    }
  });
}

export function cellRange(cell: Cell, around: boolean) {
  if (!around && cell.kind === 'code') {
    return cell.inner;
  }
  return {
    start: around ? cell.start : Math.max(cell.start, bodyStart(cell.block)),
    end: cell.end,
  };
}

export function cellMotion(
  blocks: ReadonlyArray<Block>,
  at: Anchor,
  key: string,
  count: number,
): Anchor | undefined {
  const step = key[0] === ']' ? 1 : -1;
  const type = key[1];
  for (
    let i = blocks.findIndex((block) => block.id === at.id);
    i >= 0 && i < blocks.length;
    i += step
  ) {
    const block = blocks[i];
    if (!block) {
      break;
    }
    const offsets =
      type === 'c' && block.role
        ? cellsFor(block)
            .filter((cell) => cell.kind === 'code')
            .map((cell) => cell.start)
        : type === 'e' && block.tool?.error
          ? [0]
          : type === 'm' && block.role
            ? [0]
            : (type === 't' ? block.tool : block.role?.[0] === type)
              ? [0]
              : [];
    for (const offset of step === 1 ? offsets : offsets.reverse()) {
      if (block.id === at.id && (offset - at.offset) * step <= 0) {
        continue;
      }
      if (--count === 0) {
        return { id: block.id, offset };
      }
    }
  }
  return undefined;
}

export function exportTable(rows: Array<Array<string>>, separator: ',' | '\t') {
  return rows
    .map((row) =>
      row
        .map((value) => {
          if (separator === '\t') {
            return value.replaceAll(/[\t\n\r]/gu, ' ');
          }
          return /[",\n\r]/u.test(value)
            ? `"${value.replaceAll('"', '""')}"`
            : value;
        })
        .join(separator),
    )
    .join(separator === ',' ? '\r\n' : '\n');
}
