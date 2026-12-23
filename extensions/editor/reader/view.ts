import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  matchesKey,
  renderFakeCursor,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import {
  glyphs,
  joinFitting,
  modalKey,
  ruleLabelWidth,
  ruleLine,
  styles,
} from '@devastion/lib/ui';
import { modeBadge } from '../mode-badge.ts';
import type { Text } from '../vim/text-buffer.ts';
import { groupTools } from '../transcript/blocks.ts';
import type { Anchor, Block } from '../transcript/blocks.ts';
import { TranscriptDocument } from './document.ts';
import type { Row } from './document.ts';

interface TranscriptRow {
  characters: Iterable<{ offset: number; text: string }>;
  folded: boolean;

  cursor?: number | undefined;
  end: number;
  selected: (offset: number) => boolean;
}

function transcriptRow(row: TranscriptRow, paint: (text: string) => string) {
  let display = row.folded ? glyphs().fold : ' ';
  for (const { offset, text } of row.characters) {
    const cell = text === '\t' ? ' '.repeat(visibleWidth(text)) : text;
    display +=
      offset === row.cursor
        ? renderFakeCursor(cell)
        : row.selected(offset)
          ? paint(cell)
          : cell;
  }
  return row.end === row.cursor ? display + renderFakeCursor(' ') : display;
}

function transcriptView(
  theme: Theme,
  width: number,
  height: number,
  {
    mode,
    current,
    total,
    rows,
    paint,
  }: {
    mode: string;

    current: number;
    total: number;

    rows: ReadonlyArray<TranscriptRow | undefined>;
    paint: (text: string) => string;
  },
) {
  const g = glyphs();
  const s = styles(theme);
  const room = ruleLabelWidth(width, 2);
  const badge = modeBadge(theme, mode);
  const position = current === -1 ? '' : s.meta(` ${current + 1} / ${total}`);
  const state =
    visibleWidth(badge + position) <= room - 4 ? badge + position : badge;
  const hint = (key: string, action: string, priority: number) => ({
    text: `${s.accent(key)} ${s.meta(action)}`,
    priority,
  });
  const output = [
    ruleLine(theme, width, {
      left: s.title(
        visibleWidth(`Vim transcript${state}`) <= room
          ? 'Vim transcript'
          : 'Vim',
      ),
      right: state,
    }),
  ];
  for (const [index, row] of rows.entries()) {
    output.push(
      row
        ? transcriptRow(row, paint)
        : index === 0 && total === 0
          ? s.meta(' No conversation text')
          : '',
    );
  }
  output.push(
    ruleLine(theme, width, {
      left: joinFitting(
        [
          hint('Esc', 'close', 3),
          hint('ga', 'actions', 3),
          hint('gA', 'browse', 2),
          hint('za', 'fold', 1),
          hint('[ ] c/t/u/a', 'jump', 1),
          hint('Ctrl+C', 'interrupt', 1),
        ],
        ruleLabelWidth(width),
        s.chrome(` ${g.dot} `),
      ),
    }),
  );
  return output.slice(0, height).map((line) => {
    const display = truncateToWidth(line, width, '');
    return display + ' '.repeat(Math.max(0, width - visibleWidth(display)));
  });
}

function* characters(text: Text, { start, end }: Row) {
  for (let at = start; at < end; at = text.step(at, 1)) {
    yield { offset: at, text: text.at(at) };
  }
}

export class Reader implements Component {
  readonly document = new TranscriptDocument();
  menu: Component | undefined;
  #visible?: {
    blocks: ReadonlyArray<Block>;
    folded: ReadonlySet<string>;
    result: ReadonlyArray<Block>;
  };

  get visibleBlocks() {
    const { blocks, folded } = this;
    if (this.#visible?.blocks !== blocks || this.#visible.folded !== folded) {
      this.#visible = {
        blocks,
        folded,
        result: blocks.filter(
          (block) => !block.parent || !folded.has(block.parent),
        ),
      };
    }
    return this.#visible.result;
  }
  folded: ReadonlySet<string> = new Set();
  blocks: ReadonlyArray<Block> = [];
  rows: ReadonlyArray<Row> = [];
  anchor: Anchor | undefined;
  width = 0;
  height = 1;
  top = 0;
  mode: string = 'NORMAL';
  selection: (row: Row, offset: number) => boolean = () => false;
  input: (data: string) => boolean = () => false;
  readonly #dimensions: () => number;
  readonly #redraw: () => void;
  readonly #close: () => void;
  readonly #interrupt: (key: string) => void;
  readonly #paint: (value: string) => string;
  readonly #theme: () => Theme;
  readonly #hideThinking: boolean;
  readonly #seen = new Set<string>();
  #layout?: {
    blocks: ReadonlyArray<Block>;
    folded: ReadonlySet<string>;
    width: number;
  };

  constructor(options: {
    dimensions: () => number;
    redraw: () => void;
    close: () => void;
    interrupt: (key: string) => void;
    paint: (value: string) => string;

    theme: () => Theme;
    hideThinking: boolean;
  }) {
    this.#dimensions = options.dimensions;
    this.#redraw = options.redraw;
    this.#close = options.close;
    this.#interrupt = options.interrupt;
    this.#paint = options.paint;
    this.#theme = options.theme;
    this.#hideThinking = options.hideThinking;
  }

  invalidate() {}

  dispose() {
    this.#close();
  }

  setFold(id: string, closed: boolean) {
    if (this.folded.has(id) !== closed) {
      const next = new Set(this.folded);
      if (closed) {
        next.add(id);
      } else {
        next.delete(id);
      }
      this.folded = next;
    }
  }

  update(source: ReadonlyArray<Block>) {
    const blocks = groupTools(source);
    const folded = new Set(this.folded);
    for (const block of blocks) {
      if (
        !this.#seen.has(block.id) &&
        (block.group || (block.thinking && this.#hideThinking))
      ) {
        folded.add(block.id);
      }
      this.#seen.add(block.id);
    }
    if (folded.size !== this.folded.size) {
      this.folded = folded;
    }
    this.blocks = blocks;
    this.layout();
    this.#redraw();
  }

  layout() {
    const { blocks, folded, width } = this;
    if (!width) {
      return;
    }
    if (
      this.#layout?.blocks !== blocks ||
      this.#layout.folded !== folded ||
      this.#layout.width !== width
    ) {
      this.rows = this.document.rows(this.visibleBlocks, folded, width);
      this.#layout = { blocks, folded, width };
    }
    if (!this.anchor || this.document.index(this.rows, this.anchor) === -1) {
      const last = this.rows.at(-1);
      this.anchor = last ? { id: last.id, offset: last.start } : undefined;
    }
    if (this.anchor) {
      const at = this.document.index(this.rows, this.anchor);
      this.top = Math.min(this.top, at, this.rows.length - this.height);
      this.top = Math.max(0, at - this.height + 1, this.top);
    } else {
      this.top = 0;
    }
  }

  cursor(anchor: Anchor) {
    this.anchor = anchor;
    this.layout();
    this.#redraw();
  }

  move(delta: number) {
    if (!this.anchor) {
      return;
    }
    const index = this.document.index(this.rows, this.anchor);
    const current = this.rows[index];
    const next =
      this.rows[Math.max(0, Math.min(this.rows.length - 1, index + delta))];
    if (current && next) {
      const column = visibleWidth(
        current.source.slice(current.start, this.anchor.offset),
      );
      const text = this.document.text(next.id);
      const position = text?.columnOffset(next, column) ?? next.start;
      this.cursor({
        id: next.id,
        offset:
          position === next.end && next.start < next.end
            ? (text?.step(position, -1) ?? position)
            : position,
      });
    }
  }

  handleInput(data: string) {
    if (matchesKey(data, 'ctrl+c')) {
      this.#interrupt(data);
      return;
    }
    if (this.menu) {
      this.menu.handleInput?.(data);
      this.#redraw();
      return;
    }
    if (this.input(data)) {
      return;
    }
    const key = modalKey(data);
    if (key === 'escape' || key === 'q') {
      this.#close();
    } else if (key === 'j' || key === 'k') {
      this.move(key === 'j' ? 1 : -1);
    } else if (key === 'ctrl+f' || key === 'ctrl+b') {
      this.move(key === 'ctrl+f' ? this.height : -this.height);
    }
  }

  render(width: number) {
    if (width <= 0) {
      return [];
    }
    this.width = Math.max(1, width - 2);
    const rows = Math.max(1, this.#dimensions());
    this.height = Math.max(1, rows - 2);
    if (this.menu) {
      return this.menu.render(width).slice(0, rows);
    }
    this.layout();
    const current = this.anchor
      ? this.document.index(this.rows, this.anchor)
      : -1;
    return transcriptView(this.#theme(), width, rows, {
      mode: this.mode,
      current,
      total: this.rows.length,
      rows: Array.from({ length: this.height }, (_, line) => {
        const index = this.top + line;
        const row = this.rows[index];
        return row && this.#view(row, index === current);
      }),
      paint: this.#paint,
    });
  }

  #view(row: Row, current: boolean): TranscriptRow | undefined {
    const text = this.document.text(row.id);
    if (!text) {
      return undefined;
    }
    return {
      characters: characters(text, row),
      folded: row.start === 0 && this.folded.has(row.id),
      cursor: current ? this.anchor?.offset : undefined,
      end: row.end,
      selected: (offset) => this.selection(row, offset),
    };
  }
}
