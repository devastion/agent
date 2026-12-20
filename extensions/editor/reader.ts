import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  matchesKey,
  renderFakeCursor,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';

import { ruleLine, ruleRoom } from '@devastion/lib/ui';
import { joinFitting } from '@devastion/lib/ui';
import { styles } from '@devastion/lib/ui';
import { glyphs } from '@devastion/lib/ui';
import { modeBadge } from './chrome.ts';
import { modalKey } from './prompt.ts';
import { groupTools, TranscriptDocument } from './transcript.ts';
import type { Anchor, Block, Row } from './transcript.ts';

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
    const theme = this.#theme();
    const g = glyphs();
    const s = styles(theme);
    const room = ruleRoom(width, 2);
    const mode = modeBadge(theme, this.mode);
    const position =
      current === -1 ? '' : s.meta(` ${current + 1} / ${this.rows.length}`);
    const state =
      visibleWidth(mode + position) <= room - 4 ? mode + position : mode;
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
    for (let index = this.top; index < this.top + this.height; index++) {
      const row = this.rows[index];
      output.push(
        row
          ? this.#renderRow(row, index === current)
          : index === 0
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
          ruleRoom(width),
          s.chrome(` ${g.dot} `),
        ),
      }),
    );
    return output.slice(0, rows).map((line) => {
      const display = truncateToWidth(line, width, '');
      return display + ' '.repeat(Math.max(0, width - visibleWidth(display)));
    });
  }

  #renderRow(row: Row, current: boolean) {
    const text = this.document.text(row.id);
    if (!text) {
      return '';
    }
    let display =
      row.start === 0 && this.folded.has(row.id) ? glyphs().fold : ' ';
    for (let at = row.start; at < row.end; at = text.step(at, 1)) {
      const value = text.at(at);
      const cell = value === '\t' ? ' '.repeat(visibleWidth(value)) : value;
      display +=
        current && at === this.anchor?.offset
          ? renderFakeCursor(cell)
          : this.selection(row, at)
            ? this.#paint(cell)
            : cell;
    }
    return current && row.end === this.anchor?.offset
      ? display + renderFakeCursor(' ')
      : display;
  }
}
