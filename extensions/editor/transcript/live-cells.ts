import { isRecord } from '@devastion/lib/diagnostics';
import { redactionMarkerPattern } from '@devastion/lib/permissions';
import {
  AssistantMessageComponent,
  ToolExecutionComponent,
  UserMessageComponent,
} from '@earendil-works/pi-coding-agent';
import {
  Container,
  MouseRegion,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import type { Component, TuiMouseEvent } from '@earendil-works/pi-tui';
import { glyphs, sanitizeTerminalText } from '@devastion/lib/ui';
import { isShell } from './cell-menu.ts';
import { cellsFor } from './cells.ts';
import type { Cell } from './cells.ts';
import { messageId } from './blocks.ts';
import type { Block } from './blocks.ts';

type RailButton = { label: string; key: string };

function decorateCells(
  lines: ReadonlyArray<string>,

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
    if (visibleWidth(sanitizeTerminalText(last).trimEnd()) < badgeColumn) {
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

function cellRail(
  line: string,
  width: number,
  buttons: ReadonlyArray<RailButton>,
  paint: (text: string) => string,
) {
  const space = width - visibleWidth(sanitizeTerminalText(line).trimEnd()) - 1;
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

type Source = { id: string; entryId?: string } | { user: string };
type Hit = { cell: Cell; key: string; start: number; end: number; row: number };
type Options = {
  enabled: () => boolean;
  resolve: (source: Source) => Block | undefined;
  duration: (id: string) => string | undefined;
  run: (cell: Cell, key: string, copied: () => void) => void;
  paint: (text: string, muted: boolean) => string;
  redraw: () => void;
};

function sourceOf(component: Component): Source | undefined {
  if (!isRecord(component)) {
    return;
  }
  if (typeof component['toolCallId'] === 'string') {
    return { id: `tool:${component['toolCallId']}` };
  }
  const message = component['lastMessage'];
  if (
    isRecord(message) &&
    typeof message['timestamp'] === 'number' &&
    !component['isStreaming']
  ) {
    const entryId = component['messageId'];
    return {
      id: messageId('assistant', message['timestamp']),
      ...(typeof entryId === 'string' ? { entryId } : null),
    };
  }
  if (typeof component['text'] === 'string') {
    const id = component['messageId'];
    return typeof id === 'string' ? { id } : { user: component['text'] };
  }
  return undefined;
}

function buttons(cell: Cell): Array<RailButton> {
  const result =
    cell.kind === 'file'
      ? [
          { label: 'Open', key: 'e' },
          { label: 'Copy', key: 'a' },
        ]
      : cell.text || cell.block.tool?.command
        ? [
            { label: 'Copy', key: 'y' },
            { label: 'Insert', key: 'p' },
          ]
        : cell.kind === 'group'
          ? [{ label: 'Copy', key: 'y' }]
          : [];
  if (cell.kind === 'table') {
    result.push({ label: 'TSV', key: 't' });
  }
  if (cell.kind === 'code') {
    if (isShell(cell.language) && !redactionMarkerPattern.test(cell.text)) {
      result.push({ label: 'Prepare', key: 'r' });
    } else {
      result.push({ label: 'Edit', key: 'e' });
    }
  }
  if (cell.kind === 'tool' && cell.block.tool?.error && cell.text) {
    result.push({ label: 'Explain', key: '?' });
  }
  result.push({
    label: glyphs().set === 'ascii' ? glyphs().ellipsis : '⋯',
    key: '',
  });
  return result;
}

function normalize(text: string) {
  return text.replaceAll(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function thinkingRows(component: Component, width: number) {
  const rows = new Set<number>();
  /* oxlint-disable @nkzw/no-instanceof -- Pi's rendered component classes identify thinking rows. */
  const content =
    component instanceof AssistantMessageComponent && component.children[0];
  if (content instanceof Container) {
    let start = 0;
    for (const child of content.children) {
      const end = start + child.render(width).length;

      if (child instanceof MouseRegion) {
        for (let row = start; row < end; row++) {
          rows.add(row);
        }
      }
      start = end;
    }
  }
  /* oxlint-enable @nkzw/no-instanceof */
  return rows;
}

function codeKey(text: string) {
  return sanitizeTerminalText(text).replaceAll(/\s/gu, '');
}

function locate(block: Block, rows: Array<string>, thinking: Set<number>) {
  const [whole, ...parts] = cellsFor(block);
  const cells = rows.map((_, row) => (thinking.has(row) ? undefined : whole));
  const files: Array<Hit> = [];
  const fences: Array<{ start: number; end: number; key: string }> = [];
  for (let start = 0; start < rows.length; start++) {
    if (thinking.has(start) || !rows[start]?.trimStart().startsWith('```')) {
      continue;
    }
    let end = start + 1;
    while (
      end < rows.length &&
      !thinking.has(end) &&
      rows[end]?.trim() !== '```'
    ) {
      end++;
    }
    if (end < rows.length && !thinking.has(end)) {
      fences.push({
        start,
        end: end + 1,
        key: codeKey(rows.slice(start + 1, end).join('')),
      });
      start = end;
    }
  }
  let cursor = 0;
  const words = rows.map((line, row) =>
    thinking.has(row) ? '' : normalize(line),
  );
  for (const cell of parts) {
    if (cell.kind === 'file') {
      if (files.some((hit) => hit.cell.text === cell.text)) {
        continue;
      }
      for (const [row, line] of rows.entries()) {
        if (thinking.has(row)) {
          continue;
        }
        let at = line.indexOf(cell.text);
        while (at >= 0) {
          const start = visibleWidth(line.slice(0, at));
          files.push({
            cell,
            key: 'e',
            row,
            start,
            end: start + visibleWidth(cell.text),
          });
          at = line.indexOf(cell.text, at + cell.text.length);
        }
      }
      continue;
    }
    if (cell.kind === 'code') {
      const key = codeKey(cell.text);
      const fence = fences.find(
        ({ start, key: rendered }) => start >= cursor && rendered === key,
      );
      if (fence) {
        cells.fill(cell, fence.start, fence.end);
        cursor = fence.end;
      }
      continue;
    }
    const needle = normalize(cell.text).slice(0, 20);
    const start = words.findIndex(
      (word, row) =>
        row >= cursor &&
        word &&
        needle &&
        (word.includes(needle) || needle.startsWith(word)),
    );
    if (start < 0) {
      continue;
    }
    let end = start + 1;
    while (
      end < rows.length &&
      !thinking.has(end) &&
      rows[end]?.trim() &&
      !rows[end]?.trimStart().startsWith('```')
    ) {
      end++;
    }
    cells.fill(cell, start, end);
    cursor = start + 1;
  }
  return { cells, files };
}

function createLiveCells(options: Options) {
  let active:
    | { component: Component; cell: Cell; row: number; copied?: boolean }
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const layouts = new WeakMap<
    Component,
    {
      source: ReadonlyArray<string>;
      rows: Array<string>;
      targets?: ReturnType<typeof locate>;
      hits: Array<Hit>;
      base: ReadonlyArray<string>;
      duration: string | undefined;
      width: number;
    }
  >();
  function clear() {
    if (!active) {
      return;
    }
    active = undefined;
    options.redraw();
  }
  function render(
    component: Component,
    lines: ReadonlyArray<string>,
    width: number,
  ) {
    if (!options.enabled()) {
      active = undefined;
      clearTimeout(timer);
      return lines;
    }
    const source = sourceOf(component);
    if (!source || !lines.length) {
      return lines;
    }
    const duration = 'id' in source ? options.duration(source.id) : undefined;
    let layout = layouts.get(component);
    if (
      !layout ||
      layout.source !== lines ||
      layout.width !== width ||
      layout.duration !== duration
    ) {
      const rows = lines.map(sanitizeTerminalText);
      let base = lines;
      if (!('id' in source && source.id.startsWith('tool:'))) {
        base = decorateCells(
          lines,
          rows,
          width,
          duration && options.paint(duration, true),
        );
      }
      layout = { source: lines, rows, hits: [], base, duration, width };
      layouts.set(component, layout);
      if (active?.component === component) {
        active = undefined;
      }
    }
    layout.hits = [];
    if (active?.component !== component) {
      return layout.base;
    }
    const { row, cell, copied } = active;
    const line = layout.base[row];
    if (line === undefined) {
      return layout.base;
    }
    const drawn = cellRail(
      line,
      width,
      copied ? [{ label: `${glyphs().check} Copied`, key: '' }] : buttons(cell),
      (text) => options.paint(text, false),
    );
    if (!drawn) {
      return layout.base;
    }
    if (!copied) {
      layout.hits = drawn.buttons.map((button) => ({ ...button, cell, row }));
    }
    return layout.base.with(row, drawn.line);
  }
  function mouse(component: Component, event: TuiMouseEvent) {
    if (!options.enabled()) {
      return;
    }
    const layout = layouts.get(component);
    const source = sourceOf(component);
    if (!layout || !source || event.width !== layout.width) {
      return;
    }
    if (event.type === 'drag' || event.type === 'wheel') {
      return clear();
    }
    const click = event.type === 'click' && event.button === 'left';
    if (!click && event.type !== 'move' && event.type !== 'press') {
      return;
    }
    if (!layout.targets) {
      const block = options.resolve(source);
      if (!block) {
        return clear();
      }
      layout.targets = locate(
        block,
        layout.rows,
        thinkingRows(component, layout.width),
      );
    }
    const contains = (hit: Hit) =>
      hit.row === event.y && event.x >= hit.start && event.x < hit.end;
    const button =
      active?.component === component && layout.hits.find(contains);
    const hit = button || layout.targets.files.find(contains);
    if (click && hit) {
      const block = options.resolve(source);
      const cell =
        block &&
        cellsFor(block).find(
          (candidate) =>
            candidate.kind === hit.cell.kind &&
            candidate.start === hit.cell.start,
        );
      if (!cell) {
        return clear();
      }
      const current = active;
      options.run(cell, hit.key, () => {
        if (!current || current !== active) {
          return;
        }
        current.copied = true;
        clearTimeout(timer);
        timer = setTimeout(clear, 1500);
        options.redraw();
      });
      return { handled: true };
    }
    if (button) {
      return;
    }
    const cell = layout.targets.cells[event.y];
    if (!cell) {
      return clear();
    }
    if (active?.component === component && active.cell === cell) {
      return;
    }
    clearTimeout(timer);
    let row = layout.targets.cells.indexOf(cell);
    if (cell.start === 0) {
      row = event.y;
    }
    if (
      visibleWidth(layout.rows[row]?.trimEnd() ?? '') > event.width - 7 &&
      !layout.rows[row - 1]?.trim() &&
      row > 0
    ) {
      row--;
    }
    active = { component, cell, row };
    options.redraw();
  }
  return {
    render,
    mouse,
    dispose() {
      clearTimeout(timer);
      active = undefined;
    },
  };
}

type LiveCells = ReturnType<typeof createLiveCells>;
const sessions: Array<LiveCells> = [];
let restore: Array<() => void> = [];

function wrap(proto: Component) {
  // oxlint-disable-next-line typescript/unbound-method
  const original = proto.render;
  // oxlint-disable-next-line typescript/unbound-method
  const previous = proto.handleMouse;
  const renderDescriptor = Object.getOwnPropertyDescriptor(proto, 'render');
  const mouseDescriptor = Object.getOwnPropertyDescriptor(proto, 'handleMouse');
  function draw(this: Component, width: number) {
    const lines = original.call(this, width);
    return sessions.at(-1)?.render(this, lines, width) ?? lines;
  }
  function handle(this: Component, event: TuiMouseEvent) {
    return sessions.at(-1)?.mouse(this, event) ?? previous?.call(this, event);
  }
  proto.render = draw;
  proto.handleMouse = handle;
  return () => {
    if (proto.render === draw) {
      if (renderDescriptor) {
        Object.defineProperty(proto, 'render', renderDescriptor);
      } else {
        Reflect.deleteProperty(proto, 'render');
      }
    }
    if (proto.handleMouse === handle) {
      if (mouseDescriptor) {
        Object.defineProperty(proto, 'handleMouse', mouseDescriptor);
      } else {
        delete proto.handleMouse;
      }
    }
  };
}

export function installLiveCells(options: Options) {
  const session = createLiveCells(options);
  if (!sessions.length) {
    restore = [
      AssistantMessageComponent,
      UserMessageComponent,
      ToolExecutionComponent,
    ].map((type) => wrap(type.prototype));
  }
  sessions.push(session);
  return () => {
    const index = sessions.indexOf(session);
    if (index === -1) {
      return;
    }
    sessions.splice(index, 1);
    session.dispose();
    if (!sessions.length) {
      for (const undo of restore) {
        undo();
      }
      restore = [];
    }
  };
}
