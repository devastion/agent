import {
  modalKey,
  printableKeyText,
  dropLastGrapheme,
} from '@devastion/lib/ui';
import { matchesKey } from '@earendil-works/pi-tui';

import { cellMotion, cellRange, currentCell } from '../transcript/cells.ts';
import type { Cell } from '../transcript/cells.ts';
import type { Clipboard } from '../clipboard.ts';
import { Keys } from '../vim/keys.ts';
import type { Register, Registers } from '../vim/keys.ts';
import { operationRange, registerValue } from '../vim/operations.ts';
import type { Reader } from './view.ts';
import { search, Text } from '../vim/text-buffer.ts';
import type { Shape, Span } from '../vim/text-buffer.ts';
import { blockText } from '../transcript/blocks.ts';
import type { Anchor, Block } from '../transcript/blocks.ts';
import {
  visualMode,
  visualModeForKey,
  visualShape,
} from '../vim/visual-mode.ts';

export class ReaderHistory {
  readonly marks = new Map<string, Anchor>();
  readonly back: Array<Anchor> = [];
  readonly forward: Array<Anchor> = [];

  push(anchor: Anchor) {
    this.back.push(anchor);
    this.forward.length = 0;
  }
}

class Buffer {
  readonly text: Text;
  readonly starts = new Map<string, number>();
  readonly blocks: ReadonlyArray<Block>;

  constructor(blocks: ReadonlyArray<Block>, folded: ReadonlySet<string>) {
    this.blocks = blocks;
    let offset = 0;
    this.text = new Text(
      blocks
        .map((block) => {
          this.starts.set(block.id, offset);
          const value = blockText(block, folded.has(block.id));
          offset += value.length + 1;
          return value;
        })
        .join('\n'),
    );
  }

  offset(anchor: Anchor) {
    const base = this.starts.get(anchor.id);
    return base === undefined ? undefined : base + anchor.offset;
  }

  anchor(offset: number): Anchor | undefined {
    const block = this.blocks.findLast(
      ({ id }) => (this.starts.get(id) ?? Infinity) <= offset,
    );
    if (block) {
      return {
        id: block.id,
        offset: offset - (this.starts.get(block.id) ?? 0),
      };
    }
    return undefined;
  }
}

export function connectReader(
  reader: Reader,
  history: ReaderHistory,
  registers: Registers,
  clipboard: Clipboard,
  put: (value: Register, before: boolean, count: number) => void,
  menu: (cell?: Cell) => void,
) {
  const keys = new Keys();
  let visual:
    | { anchor: Anchor; shape: Shape; code?: Cell | undefined }
    | undefined;
  let previous: { query: string; direction: 1 | -1 } | undefined;
  let pending:
    | {
        query: string;
        direction: 1 | -1;
        from: Anchor;
        folds: ReadonlySet<string>;
      }
    | undefined;
  let selected:
    | {
        buffer: Buffer;
        visual: NonNullable<typeof visual>;
        active: Anchor;
        spans: Array<Span>;
      }
    | undefined;
  let version = 0;
  const noFolds = new Set<string>();
  let unfolded: Buffer | undefined;
  let visible: { folds: ReadonlySet<string>; buffer: Buffer } | undefined;
  function view(unfold = false) {
    const { blocks, folded } = reader;
    if (unfold || folded.size === 0) {
      if (unfolded?.blocks !== blocks) {
        unfolded = new Buffer(blocks, noFolds);
      }
      return unfolded;
    }
    if (
      visible?.buffer.blocks !== reader.visibleBlocks ||
      visible.folds !== folded
    ) {
      visible = {
        folds: folded,
        buffer: new Buffer(reader.visibleBlocks, folded),
      };
    }
    return visible.buffer;
  }

  reader.selection = (row, at) => {
    const active = reader.anchor;
    if (!active || !visual) {
      selected = undefined;
      return false;
    }
    const buffer = view();
    if (
      selected?.buffer !== buffer ||
      selected.visual !== visual ||
      selected.active !== active
    ) {
      const a = buffer.offset(visual.anchor);
      const b = buffer.offset(active);
      const spans =
        a === undefined || b === undefined
          ? []
          : buffer.text.selection(a, b, visual.shape);
      selected = { buffer, visual, active, spans };
    }
    const base = buffer.starts.get(row.id);
    if (base === undefined) {
      return false;
    }
    const position = base + at;
    const { spans } = selected;
    let low = 0;
    let high = spans.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if ((spans[mid]?.end ?? Infinity) <= position) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    const span = spans[low];
    return span !== undefined && span.start <= position;
  };

  function jump(target: Anchor | undefined, remember = false) {
    if (!target) {
      return false;
    }
    const block = reader.blocks.find(({ id }) => id === target.id);
    if (
      !block ||
      target.offset < 0 ||
      target.offset >
        block.label.length + Number(Boolean(block.text)) + block.text.length
    ) {
      return false;
    }
    if (
      remember &&
      reader.anchor &&
      (target.id !== reader.anchor.id || target.offset !== reader.anchor.offset)
    ) {
      history.push(reader.anchor);
    }
    if (block.parent) {
      reader.setFold(block.parent, false);
    }
    if (target.offset > block.label.length) {
      reader.setFold(target.id, false);
    }
    reader.cursor(target);
    return true;
  }

  function find(query: string, from: Anchor, direction: 1 | -1, count = 1) {
    const all = view(true);
    const offset = all.offset(from);
    if (offset !== undefined) {
      const match = search(all.text, query, offset, direction, count);
      return match === undefined ? undefined : all.anchor(match);
    }
    return undefined;
  }

  function searchInput(data: string) {
    if (!pending) {
      return false;
    }
    const state = pending;
    if (matchesKey(data, 'escape')) {
      reader.folded = state.folds;
      pending = undefined;
      reader.mode = 'NORMAL';
      jump(state.from);
    } else if (matchesKey(data, 'enter')) {
      pending = undefined;
      reader.mode = 'NORMAL';
      if (state.query) {
        previous = { query: state.query, direction: state.direction };
        if (
          reader.anchor &&
          (reader.anchor.id !== state.from.id ||
            reader.anchor.offset !== state.from.offset)
        ) {
          history.push(state.from);
        }
      }
      reader.cursor(reader.anchor ?? state.from);
    } else {
      const value = printableKeyText(data);
      if (matchesKey(data, 'backspace')) {
        state.query = dropLastGrapheme(state.query);
      } else if (value) {
        state.query += value;
      }
      reader.mode = (state.direction === 1 ? '/' : '?') + state.query;
      jump(find(state.query, state.from, state.direction) ?? state.from);
    }
    return true;
  }

  function toggleFold(at: Anchor, action: string) {
    const block = reader.blocks.find(({ id }) => id === at.id);
    if (!block?.foldable) {
      return;
    }
    if (action === 'zc' || (action === 'za' && !reader.folded.has(at.id))) {
      reader.setFold(at.id, true);
      jump({ id: at.id, offset: 0 });
    } else {
      reader.setFold(at.id, false);
      jump(at);
    }
  }

  function walkHistory(at: Anchor, back: boolean) {
    const from = back ? history.back : history.forward;
    const to = back ? history.forward : history.back;
    while (from.length) {
      if (jump(from.pop())) {
        to.push(at);
        return;
      }
    }
  }

  reader.input = (data) => {
    const revision = ++version;
    if (searchInput(data)) {
      return true;
    }
    const key = modalKey(data);
    const active = reader.anchor;
    if (key === 'escape' && (visual || keys.pending)) {
      keys.reset();
      visual = undefined;
      reader.mode = 'NORMAL';
      jump(active);
      return true;
    }
    if (
      !active ||
      key === 'escape' ||
      (key === 'q' && !keys.pending && !visual)
    ) {
      return false;
    }
    const command = keys.feed(key, Boolean(visual));
    if (!command) {
      return true;
    }
    const action = command.key;
    const mode = visualModeForKey(action);
    const shape = mode ? visualShape(mode) : undefined;
    if (
      !command.operator &&
      !command.object &&
      ['j', 'k', 'ctrl+d', 'ctrl+u', 'ctrl+f', 'ctrl+b'].includes(action)
    ) {
      const page =
        action === 'ctrl+d' || action === 'ctrl+u'
          ? Math.ceil(reader.height / 2)
          : action === 'j' || action === 'k'
            ? 1
            : reader.height;
      const direction = ['j', 'ctrl+d', 'ctrl+f'].includes(action) ? 1 : -1;
      reader.move(page * direction * command.count);
      return true;
    }
    if (!command.operator && !visual && (action === 'ga' || action === 'gA')) {
      const block = reader.blocks.find(({ id }) => id === active.id);
      if (action === 'gA') {
        menu();
      } else if (block) {
        const cell = currentCell(
          block,
          reader.folded.has(block.id) ? 0 : active.offset,
        );
        if (cell) {
          menu(cell);
        }
      }
      return true;
    }
    if (!command.operator && /^(?:\[|\])[ctuame]$/u.test(action)) {
      jump(cellMotion(reader.blocks, active, action, command.count), true);
      return true;
    }
    if (
      command.object &&
      (command.operator === 'y' || visual) &&
      /^[caupt]$/u.test(action)
    ) {
      const block = reader.blocks.find(({ id }) => id === active.id);
      const cell = block && currentCell(block, active.offset, action);
      if (!cell || command.count !== 1) {
        return true;
      }
      const span = cellRange(cell, command.object === 'a');
      if (span.end <= span.start) {
        return true;
      }
      if (visual) {
        visual = {
          anchor: { id: active.id, offset: span.start },
          shape: 'char',
          code: action === 'c' && command.object === 'i' ? cell : undefined,
        };
        reader.mode = 'VISUAL';
        const text = reader.folded.has(active.id)
          ? new Text(blockText(cell.block, false))
          : reader.document.text(active.id);
        jump({ id: active.id, offset: text?.step(span.end, -1) ?? span.start });
      } else {
        const part =
          command.object === 'i'
            ? cell.text
            : blockText(cell.block, false).slice(span.start, span.end);
        const value: Register = { shape: 'char', parts: [part] };
        if (command.register === '+') {
          void clipboard.write(value);
        } else {
          registers.write(value, command.register);
        }
      }
      return true;
    }
    const buffer = view();
    const at = buffer.offset(active);
    if (at === undefined) {
      return true;
    }
    if (command.operator === 'y' || (visual && action === 'y')) {
      const start = visual ? buffer.offset(visual.anchor) : undefined;
      const selection =
        start !== undefined && visual
          ? {
              spans: buffer.text.selection(start, at, visual.shape),
              shape: visual.shape,
            }
          : operationRange(buffer.text, at, command);
      if (selection) {
        const code = visual?.code;
        const value: Register =
          code?.kind === 'code' &&
          code.block.id === active.id &&
          buffer.blocks.includes(code.block) &&
          selection.spans[0]?.end ===
            (buffer.starts.get(active.id) ?? 0) + code.inner.end
            ? { shape: 'char', parts: [code.text] }
            : registerValue(buffer.text, selection.spans, selection.shape);
        if (command.register === '+') {
          void clipboard.write(value);
        } else {
          registers.write(value, command.register);
        }
        visual = undefined;
        reader.mode = 'NORMAL';
        jump(active);
      }
    } else if (command.operator) {
      return true;
    } else if (shape) {
      visual =
        visual?.shape === shape
          ? undefined
          : { anchor: visual?.anchor ?? active, shape };
      reader.mode = visual ? visualMode(visual.shape) : 'NORMAL';
      jump(active);
    } else if (visual && command.object) {
      const span = buffer.text.object(
        at,
        action,
        command.object === 'a',
        command.count,
      );
      const anchor = span && buffer.anchor(span.start);
      if (span && anchor) {
        visual = { anchor, shape: 'char' };
        reader.mode = 'VISUAL';
        jump(buffer.anchor(buffer.text.step(span.end, -1)));
      }
    } else if ((action === 'p' || action === 'P') && !visual) {
      if (command.register === '+') {
        void clipboard
          .read()
          .then((value) =>
            value && revision === version
              ? put(value, action === 'P', command.count)
              : undefined,
          );
      } else {
        const value = registers.read(command.register);
        if (value) {
          put(value, action === 'P', command.count);
        }
      }
    } else if (action === '/' || action === '?') {
      visual = undefined;
      pending = {
        query: '',
        from: active,
        direction: action === '/' ? 1 : -1,
        folds: reader.folded,
      };
      reader.mode = action;
      jump(active);
    } else if (previous && (action === 'n' || action === 'N')) {
      const direction =
        action === 'n' ? previous.direction : previous.direction === 1 ? -1 : 1;
      jump(find(previous.query, active, direction, command.count), true);
    } else if (action === 'za' || action === 'zo' || action === 'zc') {
      toggleFold(active, action);
    } else if (
      action === 'm' &&
      command.argument &&
      /^[a-z]$/u.test(command.argument)
    ) {
      history.marks.set(command.argument, active);
    } else if ((action === '`' || action === "'") && command.argument) {
      jump(history.marks.get(command.argument), true);
    } else if (action === 'ctrl+o' || action === 'tab' || action === 'ctrl+i') {
      walkHistory(active, action === 'ctrl+o');
    } else if (action === ']]' || action === '[[') {
      const index = reader.visibleBlocks.findIndex(
        ({ id }) => id === active.id,
      );
      const block =
        reader.visibleBlocks[
          index + (action === ']]' ? command.count : -command.count)
        ];
      jump(block ? { id: block.id, offset: 0 } : undefined, true);
    } else {
      const motion = buffer.text.motion(
        at,
        action,
        command.count,
        command.argument,
        command.counted,
      );
      if (motion) {
        jump(
          buffer.anchor(buffer.text.normal(motion.to)),
          action === 'gg' || action === 'G',
        );
      }
    }
    return true;
  };
  return jump;
}
