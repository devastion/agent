import type { Command, Register } from './keys.ts';
import { Text } from './text-buffer.ts';
import type { Shape, Span } from './text-buffer.ts';

export type Snapshot = { value: string; offset: number };
export const putLimit = 1024 * 1024;

export function startsShellCommand(current: string, result: string) {
  return (
    !current.trimStart().startsWith('!') && result.trimStart().startsWith('!')
  );
}

export function registerValue(
  text: Text,
  spans: Array<Span>,
  shape: Shape,
): Register {
  return {
    shape,
    parts: spans.map(({ start, end, lastLine }) =>
      text.value.slice(
        start,
        lastLine !== undefined && lastLine + 1 < text.lines.length
          ? end - 1
          : end,
      ),
    ),
  };
}

export function splice(
  value: string,
  start: number,
  end: number,
  replacement: string,
) {
  return value.slice(0, start) + replacement + value.slice(end);
}

export function insertRegister(
  text: Text,
  offset: number,
  value: Register,
  before: boolean,
  count: number,
): Snapshot | undefined {
  const row = text.line(offset);
  const bounds = text.bounds(row);
  if (value.shape !== 'block') {
    const unitLength =
      value.parts.reduce((sum, part) => sum + Buffer.byteLength(part), 0) +
      Math.max(0, value.parts.length - 1) +
      Number(value.shape === 'line');
    if (Buffer.byteLength(text.value) + unitLength * count > putLimit) {
      return undefined;
    }
  }
  if (value.shape === 'line') {
    const after = !before && row === text.lines.length - 1;
    const at = before ? bounds.start : (text.lines[row + 1] ?? bounds.end);
    const payload = `${value.parts.join('\n')}\n`.repeat(count);
    const insert = after ? `\n${payload.slice(0, -1)}` : payload;
    return {
      value: splice(text.value, at, at, insert),
      offset: at + Number(after),
    };
  }
  const at = !before && offset < bounds.end ? text.step(offset, 1) : offset;
  if (value.shape === 'char') {
    const insert = value.parts.join('\n').repeat(count);
    return {
      value: splice(text.value, at, at, insert),
      offset: at + Math.max(0, new Text(insert).step(insert.length, -1)),
    };
  }
  const lines = text.value.split('\n');
  const column = text.column(at);
  let length = Buffer.byteLength(text.value);
  for (const [index, part] of value.parts.entries()) {
    const target = row + index;
    const line = new Text(lines[target] ?? '');
    const pos = line.columnOffset(line.bounds(0), column);
    const padding = Math.max(0, column - line.column(pos));
    length +=
      padding +
      Buffer.byteLength(part) * count +
      Math.max(0, target + 1 - lines.length);
    if (length > putLimit) {
      return undefined;
    }
    lines[target] = splice(
      line.value,
      pos,
      pos,
      ' '.repeat(padding) + part.repeat(count),
    );
  }
  return { value: lines.join('\n'), offset: at };
}

export function operationRange(
  text: Text,
  at: number,
  command: Command,
): { spans: Array<Span>; shape: Shape } | undefined {
  if (command.object) {
    const span = text.object(
      at,
      command.key,
      command.object === 'a',
      command.count,
    );
    return span ? { spans: [span], shape: 'char' } : undefined;
  }
  if (command.key === command.operator) {
    const line = Math.min(
      text.lines.length - 1,
      text.line(at) + command.count - 1,
    );
    return {
      spans: text.selection(at, text.bounds(line).start, 'line'),
      shape: 'line',
    };
  }
  const isChangeWord =
    command.operator === 'c' &&
    (command.key === 'w' || command.key === 'W') &&
    /\S/u.test(text.at(at));
  const motion =
    isChangeWord && command.count === 1
      ? text.object(at, command.key, false, 1)
      : undefined;
  if (motion) {
    return { spans: [{ start: at, end: motion.end }], shape: 'char' };
  }
  const changeKey = command.key === 'W' ? 'E' : 'e';
  const target = text.motion(
    at,
    isChangeWord ? changeKey : command.key,
    command.count,
    command.argument,
    command.counted,
  );
  if (target) {
    return {
      spans: text.operator(at, target),
      shape: target.linewise ? 'line' : 'char',
    };
  }
  return undefined;
}

export function scaledSelection(text: Text, spans: Array<Span>, shape: Shape) {
  const first = spans[0];
  const last = spans.at(-1);
  if (!first || !last) {
    return () => ({ spans: [], shape });
  }
  const cells = text.cell(last.end) - text.cell(first.start);
  const rows =
    shape === 'line'
      ? (last.lastLine ?? text.line(last.start)) - text.line(first.start) + 1
      : spans.length;
  const width = Math.max(
    1,
    ...spans.map(({ start, end }) => text.column(end) - text.column(start)),
  );
  return (next: Text, at: number) => {
    const line = next.line(at);
    const endLine = Math.min(next.lines.length - 1, line + rows - 1);
    if (shape === 'char') {
      return { shape, spans: [{ start: at, end: next.step(at, cells) }] };
    }
    if (shape === 'line') {
      return {
        shape,
        spans: next.selection(at, next.bounds(endLine).start, shape),
      };
    }
    const column = next.column(at);
    const block = Array.from({ length: endLine - line + 1 }, (_, row) => {
      const bounds = next.bounds(line + row);
      const start = next.columnOffset(bounds, column);
      const edge = next.columnOffset(bounds, column + width - 1);
      return { start, end: edge === bounds.end ? edge : next.step(edge, 1) };
    });
    return { shape, spans: block };
  };
}
