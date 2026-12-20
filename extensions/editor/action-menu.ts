import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  matchesKey,
  SelectList,
  truncateToWidth,
} from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';

import { ruleLine, ruleRoom } from '@devastion/lib/ui';
import { joinFitting } from '@devastion/lib/ui';
import { styles } from '@devastion/lib/ui';
import { glyphs } from '@devastion/lib/ui';
import { actionsFor, cellTitle } from './actions.ts';
import type { Action, Actions } from './actions.ts';
import { cellsFor } from './cells.ts';
import type { Cell } from './cells.ts';
import { modalKey, printable } from './prompt.ts';
import { Text } from './text.ts';
import type { Block } from './transcript.ts';

function preview(cell: Cell) {
  const command = cell.kind === 'tool' ? cell.block.tool?.command : undefined;
  return (command ?? cell.text).slice(0, 180).replaceAll(/\s+/gu, ' ').trim();
}

function cellKey(cell: Cell) {
  return `${cell.block.id}:${cell.kind}:${cell.start}`;
}

export class ActionMenu implements Component {
  #source: ReadonlyArray<Block>;
  #cells = new Map<string, Cell>();
  readonly #blocks: () => ReadonlyArray<Block>;
  readonly #actions: Actions;
  readonly #close: (target?: Cell) => void;
  readonly #height: () => number;
  readonly #theme: () => Theme;
  readonly #mask: (text: string) => string;
  #current: Cell | undefined;
  #choices: Array<Action> = [];
  #query = '';
  #filtering = false;
  #list: SelectList;
  #selected: string | undefined;

  constructor(options: {
    blocks: () => ReadonlyArray<Block>;
    current?: Cell | undefined;
    actions: Actions;
    close: (target?: Cell) => void;
    height: () => number;
    mask: (text: string) => string;
    theme: () => Theme;
  }) {
    this.#theme = options.theme;
    this.#actions = options.actions;
    this.#height = options.height;
    this.#mask = options.mask;
    this.#current = options.current;
    this.#close = options.close;
    this.#blocks = options.blocks;
    this.#source = this.#blocks();
    this.#list = this.#build();
  }

  #build(selected?: string) {
    const needle = this.#query.toLowerCase();
    const cell = this.#current;
    this.#choices = cell ? actionsFor(cell, this.#actions) : [];
    if (!cell) {
      this.#cells = new Map(
        this.#source
          .flatMap(cellsFor)
          .reverse()
          .map((item) => [cellKey(item), item]),
      );
    }
    const items = cell
      ? this.#choices.map(({ key, label }) => ({
          label: `${key}  ${label}`,
          value: key,
        }))
      : [...this.#cells].flatMap(([value, item]) => {
          const label = cellTitle(item);
          if (
            needle &&
            !label.toLowerCase().includes(needle) &&
            !item.text.toLowerCase().includes(needle) &&
            !item.block.tool?.command?.toLowerCase().includes(needle)
          ) {
            return [];
          }
          return [{ label, value, description: preview(item) }];
        });
    const list = new SelectList(
      items,
      Math.max(1, Math.min(12, this.#height() - 3)),
      getSelectListTheme(),
    );
    list.setSelectedIndex(items.findIndex((item) => item.value === selected));
    list.onCancel = () => {
      if (this.#current && this.#selected !== undefined) {
        this.#current = undefined;
        this.#list = this.#build(this.#selected);
      } else {
        this.#close();
      }
    };
    list.onSelect = ({ value }) => {
      if (cell) {
        this.#run(value);
      } else {
        this.#current = this.#cells.get(value);
        this.#selected = value;
        this.#list = this.#build();
      }
    };
    return list;
  }

  #target() {
    return (
      this.#current ??
      this.#cells.get(this.#list.getSelectedItem()?.value ?? '')
    );
  }

  #refresh() {
    const blocks = this.#blocks();
    if (blocks === this.#source) {
      return;
    }
    this.#source = blocks;
    let selected = this.#list.getSelectedItem()?.value;
    if (this.#current) {
      const current = this.#current;
      const block = blocks.find((item) => item.id === current.block.id);
      this.#current =
        block &&
        cellsFor(block).find(
          (cell) => cell.kind === current.kind && cell.start === current.start,
        );
      if (!this.#current) {
        selected = this.#selected;
      }
    }
    this.#list = this.#build(selected);
  }

  #run(key: string) {
    const cell = this.#target();
    if (!cell) {
      return;
    }
    const choices = actionsFor(cell, this.#actions);
    const action = choices.find((item) => item.key === key);
    if (action) {
      this.#close();
      action.run();
    }
  }

  handleInput(data: string) {
    this.#refresh();
    const key = modalKey(data);
    if (this.#filtering) {
      if (matchesKey(data, 'escape') || matchesKey(data, 'ctrl+c')) {
        this.#filtering = false;
        this.#query = '';
      } else if (matchesKey(data, 'enter')) {
        this.#filtering = false;
        return;
      } else if (matchesKey(data, 'backspace')) {
        this.#query = this.#query.slice(
          0,
          new Text(this.#query).step(this.#query.length, -1),
        );
      } else if (printable(data)) {
        this.#query += printable(data);
      } else {
        this.#list.handleInput(data);
        return;
      }
      this.#list = this.#build();
    } else if (key === 'Y' && this.#current) {
      this.#run(this.#current.kind === 'tool' ? 'o' : 'y');
    } else if (key === ' ') {
      const target = this.#target();
      if (target) {
        this.#close(target);
      }
    } else if (!this.#current && key === '/') {
      this.#filtering = true;
    } else if (
      this.#current
        ? this.#choices.some((item) => item.key === key)
        : key === 'y' || key === 'p'
    ) {
      this.#run(key);
    } else {
      this.#list.handleInput(data);
    }
  }

  invalidate() {
    this.#list.invalidate();
  }

  render(width: number) {
    this.#refresh();
    const theme = this.#theme();
    const g = glyphs();
    const s = styles(theme);
    const dot = s.chrome(` ${g.dot} `);
    const title = this.#current
      ? s.title(cellTitle(this.#current)) + dot + s.meta(preview(this.#current))
      : s.title('Cells') +
        (this.#query || this.#filtering
          ? s.meta(
              `  /${this.#mask(this.#query)}${this.#filtering ? g.caret : ''}`,
            )
          : '');
    const hints: ReadonlyArray<readonly [key: string, action: string]> =
      this.#filtering
        ? [
            ['Enter', 'finish filter'],
            ['Esc', 'clear'],
          ]
        : this.#current
          ? [
              ['Enter', 'select'],
              ['Space', 'jump'],
              ['Esc', 'back'],
            ]
          : [
              ['/', 'filter'],
              ['Enter', 'actions'],
              ['Space', 'jump'],
              ['y', 'copy'],
              ['p', 'insert'],
              ['Esc', 'back'],
            ];
    return [
      ruleLine(theme, width, { left: title }),
      ...this.#list.render(width),
      ruleLine(theme, width, {
        left: joinFitting(
          hints.map(([key, action], index) => ({
            text: `${s.accent(key)} ${s.meta(action)}`,

            priority: index === hints.length - 1 ? 1 : 0,
          })),
          ruleRoom(width),
          dot,
        ),
      }),
    ].map((line) => truncateToWidth(line, width, ''));
  }
}
