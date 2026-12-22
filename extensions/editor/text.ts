import { visibleWidth } from '@earendil-works/pi-tui';

const segmenter = new Intl.Segmenter();
const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const kind = (value: string, big: boolean) =>
  /^\s*$/u.test(value) ? 0 : big || /^[\p{L}\p{N}\p{M}_]/u.test(value) ? 1 : 2;

export type Span = { start: number; end: number; lastLine?: number };
export type Shape = 'char' | 'line' | 'block';
export type Motion = { to: number; inclusive?: boolean; linewise?: boolean };

function lastAtOrBefore(sorted: ReadonlyArray<number>, offset: number) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((sorted[middle] ?? Infinity) <= offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return Math.max(0, low - 1);
}

export class Text {
  readonly cells: Array<{ index: number; segment: string }>;
  readonly starts: Array<number>;
  readonly lines = [0];
  readonly value: string;

  constructor(value: string) {
    this.value = value;
    this.cells = [...segmenter.segment(value)];
    this.starts = [...this.cells.map(({ index }) => index), value.length];
    for (const { index, segment } of this.cells) {
      if (segment === '\n') {
        this.lines.push(index + 1);
      }
    }
  }

  at(offset: number) {
    return this.cells[this.cell(offset)]?.segment ?? '';
  }

  cell(offset: number) {
    return lastAtOrBefore(this.starts, offset);
  }

  step(offset: number, amount: number): number {
    const next = Math.max(
      0,
      Math.min(this.cells.length, this.cell(offset) + amount),
    );
    return this.cells[next]?.index ?? this.value.length;
  }

  line(offset: number) {
    return lastAtOrBefore(this.lines, offset);
  }

  bounds(line: number): Span {
    const start = this.lines[line];
    if (start === undefined) {
      throw new RangeError(`Invalid text line: ${line}`);
    }
    return { start, end: (this.lines[line + 1] ?? this.value.length + 1) - 1 };
  }

  column(offset: number) {
    return visibleWidth(
      this.value.slice(this.bounds(this.line(offset)).start, offset),
    );
  }

  columnOffset({ start, end }: Span, column: number) {
    let width = 0;
    for (let at = start; at < end; at = this.step(at, 1)) {
      width += visibleWidth(this.at(at));
      if (width > column) {
        return at;
      }
    }
    return end;
  }

  rows(width: number): Array<Span> {
    const rows: Array<Span> = [];
    for (let index = 0; index < this.lines.length; index++) {
      const { start, end } = this.bounds(index);
      let row = start;
      let columns = 0;
      for (let at = start; at < end; at = this.step(at, 1)) {
        const cell = visibleWidth(this.at(at));
        if (at > row && columns + cell > width) {
          rows.push({ start: row, end: at });
          row = at;
          columns = 0;
        }
        columns += cell;
      }
      rows.push({ start: row, end });
    }
    return rows;
  }

  normal(offset: number) {
    const { start, end } = this.bounds(this.line(offset));
    return offset >= end && end > start ? this.step(end, -1) : offset;
  }

  first(line: number) {
    const { start, end } = this.bounds(line);
    const relative = this.value.slice(start, end).search(/\S/u);
    return relative < 0 ? start : start + relative;
  }

  selection(a: number, b: number, shape: Shape): Array<Span> {
    const first = Math.min(this.line(a), this.line(b));
    const last = Math.max(this.line(a), this.line(b));
    if (shape === 'char') {
      return [{ start: Math.min(a, b), end: this.step(Math.max(a, b), 1) }];
    }
    if (shape === 'line') {
      return [
        {
          start: this.bounds(first).start,
          end: this.lines[last + 1] ?? this.value.length,
          lastLine: last,
        },
      ];
    }
    const left = Math.min(this.column(a), this.column(b));
    const right = Math.max(
      this.column(a) + Math.max(1, visibleWidth(this.at(a))),
      this.column(b) + Math.max(1, visibleWidth(this.at(b))),
    );
    return Array.from({ length: last - first + 1 }, (_, index) => {
      const line = this.bounds(first + index);
      const start = this.columnOffset(line, left);
      const edge = this.columnOffset(line, right - 1);
      return { start, end: edge === line.end ? edge : this.step(edge, 1) };
    });
  }

  operator(from: number, motion: Motion): Array<Span> {
    if (motion.linewise) {
      return this.selection(from, motion.to, 'line');
    }
    const start = Math.min(from, motion.to);
    const end = Math.max(from, motion.to);
    return [{ start, end: motion.inclusive ? this.step(end, 1) : end }];
  }

  motion(
    from: number,
    key: string,
    count: number,
    argument = '',
    counted = false,
  ): Motion | undefined {
    const line = this.line(from);
    const { start, end } = this.bounds(line);
    if (key === 'h' || key === 'l') {
      return {
        to: Math.min(
          end,
          Math.max(start, this.step(from, key === 'h' ? -count : count)),
        ),
      };
    }
    if (key === '0') {
      return { to: start };
    }
    if (key === '^') {
      return { to: this.first(line) };
    }
    if (key === '$') {
      const last = this.bounds(
        Math.min(this.lines.length - 1, line + count - 1),
      );
      return {
        to: last.start === last.end ? last.end : this.step(last.end, -1),
        inclusive: last.start !== last.end,
      };
    }
    if (key === 'j' || key === 'k') {
      const target = Math.max(
        0,
        Math.min(this.lines.length - 1, line + (key === 'j' ? count : -count)),
      );
      if (target === line) {
        return undefined;
      }
      return {
        to: this.columnOffset(this.bounds(target), this.column(from)),
        linewise: true,
      };
    }
    if (key === 'gg' || key === 'G') {
      const target = counted
        ? Math.min(count - 1, this.lines.length - 1)
        : key === 'gg'
          ? 0
          : this.lines.length - 1;
      return { to: this.first(target), linewise: true };
    }
    if ('wbeWBE'.includes(key) && key.length === 1) {
      return this.word(from, key, count);
    }
    if ('fFtT'.includes(key) && key.length === 1) {
      const delta = key === key.toLowerCase() ? 1 : -1;
      let to = from;
      for (
        let at = this.step(from, delta);
        at >= start && at < end && at !== to;
        at = this.step(at, delta)
      ) {
        to = at;
        if (this.at(at) === argument && --count === 0) {
          return {
            to: key.toLowerCase() === 't' ? this.step(at, -delta) : at,
            inclusive: delta > 0,
          };
        }
      }
    }
    if (key === '{' || key === '}') {
      const boundaries = [...this.value.matchAll(/\n[ \t]*\n/gu)].map(
        (match) => (match.index ?? 0) + match[0].length,
      );
      let to = from;
      for (let index = 0; index < count; index++) {
        const next =
          key === '}'
            ? boundaries.find((boundary) => boundary > to)
            : boundaries.filter((boundary) => boundary < to).at(-1);
        if (next === undefined) {
          break;
        }
        to = next;
      }
      return { to, linewise: true };
    }
    if (key === '%') {
      for (let at = from; at < end; at = this.step(at, 1)) {
        const value = this.at(at);
        const open = Object.keys(pairs).find(
          (candidate) => pairs[candidate] === value,
        );
        if (!open && !pairs[value]) {
          continue;
        }
        const direction = open ? -1 : 1;
        const match = open ?? pairs[value];
        let depth = 1;
        for (
          let index = this.cell(at) + direction;
          index >= 0 && index < this.cells.length;
          index += direction
        ) {
          const cell = this.cells[index];
          if (!cell) {
            break;
          }
          if (cell.segment === value) {
            depth++;
          }
          if (cell.segment === match && --depth === 0) {
            return { to: cell.index, inclusive: true };
          }
        }
        return undefined;
      }
    }
    return undefined;
  }

  word(from: number, key: string, count: number): Motion {
    const big = key === key.toUpperCase();
    const type = key.toLowerCase();
    const last = this.cells.length;
    const group = (index: number) =>
      kind(this.cells[index]?.segment ?? '', big);
    let at = this.cell(from);
    for (let n = 0; n < count; n++) {
      if (type === 'b') {
        if (at > 0) {
          at--;
        }
        while (at > 0 && !group(at)) {
          at--;
        }
        while (at > 0 && group(at - 1) === group(at)) {
          at--;
        }
      } else if (type === 'e') {
        at = Math.min(at + 1, last);
        while (at < last && !group(at)) {
          at++;
        }
        while (at + 1 < last && group(at + 1) === group(at)) {
          at++;
        }
      } else {
        const previous = group(at);
        while (at < last && group(at) === previous) {
          at++;
        }
        while (at < last && !group(at)) {
          at++;
        }
      }
    }
    return {
      to: this.cells[at]?.index ?? this.value.length,
      inclusive: type === 'e',
    };
  }

  object(
    at: number,
    key: string,
    around: boolean,
    count: number,
  ): Span | undefined {
    if (key === 'w' || key === 'W') {
      const big = key === 'W';
      let start = at;
      let end = at;
      const category = kind(this.at(at), big);
      while (
        start > 0 &&
        kind(this.at(this.step(start, -1)), big) === category
      ) {
        start = this.step(start, -1);
      }
      while (end < this.value.length && kind(this.at(end), big) === category) {
        end = this.step(end, 1);
      }
      for (let n = 1; n < count && end < this.value.length; n++) {
        while (end < this.value.length && !kind(this.at(end), big)) {
          end = this.step(end, 1);
        }
        const next = kind(this.at(end), big);
        while (end < this.value.length && kind(this.at(end), big) === next) {
          end = this.step(end, 1);
        }
      }
      if (around) {
        const before = end;
        while (end < this.value.length && /^[ \t]$/u.test(this.at(end))) {
          end = this.step(end, 1);
        }
        if (end === before) {
          while (start > 0 && /^[ \t]$/u.test(this.at(this.step(start, -1)))) {
            start = this.step(start, -1);
          }
        }
      }
      return { start, end };
    }
    const line = this.bounds(this.line(at));
    const quote = ['"', "'", '`'].includes(key);
    const open =
      key === 'b'
        ? '('
        : key === 'B'
          ? '{'
          : Object.keys(pairs).find(
              (candidate) => candidate === key || pairs[candidate] === key,
            );
    if (!quote && !open) {
      return undefined;
    }
    const matches: Array<Span> = [];
    const stack: Array<number> = [];
    let escaped = false;
    for (const { index, segment } of this.cells) {
      if (quote) {
        if (index < line.start) {
          continue;
        }
        if (index >= line.end) {
          break;
        }
        if (segment === key && !escaped) {
          const start = stack.pop();
          if (start === undefined) {
            stack.push(index);
          } else {
            matches.push({ start, end: index });
          }
        }
        escaped = segment === '\\' && !escaped;
      } else if (segment === open) {
        stack.push(index);
      } else if (open && segment === pairs[open]) {
        const start = stack.pop();
        if (start !== undefined) {
          matches.push({ start, end: index });
        }
      }
    }
    const match =
      matches.filter(({ start, end }) => start <= at && end >= at)[count - 1] ??
      (quote && count === 1
        ? matches.find(({ start }) => start > at)
        : undefined);
    if (match) {
      return {
        start: around ? match.start : this.step(match.start, 1),
        end: around ? this.step(match.end, 1) : match.end,
      };
    }
    return undefined;
  }
}

export function search(
  text: Text,
  query: string,
  from: number,
  direction: 1 | -1,
  count = 1,
) {
  if (!query) {
    return undefined;
  }
  const expression = new RegExp(
    RegExp.escape(query),
    /\p{Lu}/u.test(query) ? 'gu' : 'giu',
  );
  const starts = new Set(text.starts);
  const matches: Array<number> = [];
  for (const match of text.value.matchAll(expression)) {
    if (starts.has(match.index) && starts.has(match.index + match[0].length)) {
      matches.push(match.index);
    }
  }
  if (!matches.length) {
    return undefined;
  }
  if (direction === -1) {
    matches.reverse();
  }
  const first = matches.findIndex((index) => (index - from) * direction > 0);
  return matches[(Math.max(0, first) + count - 1) % matches.length];
}

/** Deletes the last visible character, as Backspace does. */
export function withoutLast(value: string) {
  return value.slice(0, new Text(value).step(value.length, -1));
}
