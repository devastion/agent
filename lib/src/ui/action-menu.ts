import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  matchesKey,
  SelectList,
  truncateToWidth,
} from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import { ruleLine, ruleRoom } from './frame.ts';
import { modalKey, printable, withoutLast } from './keys.ts';
import { joinFitting } from './layout.ts';
import { styles } from './style.ts';
import { glyphs } from './tokens.ts';

export type MenuAction = { key: string; label: string; run: () => void };
export interface MenuItem {
  id: string;
  title: string;
  preview: string;
  /** Texts that the filter searches. */
  search: ReadonlyArray<string>;
  /** Key of the action that `Y` runs. */
  copyAll: string;
  actions: () => ReadonlyArray<MenuAction>;
}

/** Lists items and the actions of the chosen one. */
export class ActionMenu implements Component {
  #source: ReadonlyArray<MenuItem>;
  readonly #items: () => ReadonlyArray<MenuItem>;
  readonly #close: (target?: string) => void;
  readonly #height: () => number;
  readonly #theme: () => Theme;
  readonly #mask: (text: string) => string;
  #current: MenuItem | undefined;
  #choices: ReadonlyArray<MenuAction> = [];
  #query = '';
  #filtering = false;
  #list: SelectList;
  #selected: string | undefined;

  constructor(options: {
    /** Returns the same array until the items change. */
    items: () => ReadonlyArray<MenuItem>;
    /** ID of the item to open first. */
    current?: string | undefined;
    /** Runs when the menu closes, with the ID of an item to jump to. */
    close: (target?: string) => void;
    height: () => number;
    mask: (text: string) => string;
    theme: () => Theme;
  }) {
    this.#theme = options.theme;
    this.#height = options.height;
    this.#mask = options.mask;
    this.#close = options.close;
    this.#items = options.items;
    this.#source = this.#items();
    this.#current = this.#find(options.current);
    this.#list = this.#build();
  }

  #find(id: string | undefined) {
    return this.#source.find((item) => item.id === id);
  }

  #build(selected?: string) {
    const needle = this.#query.toLowerCase();
    const current = this.#current;
    this.#choices = current?.actions() ?? [];
    const items = current
      ? this.#choices.map(({ key, label }) => ({
          label: `${key}  ${label}`,
          value: key,
        }))
      : this.#source
          .filter(({ title, search }) =>
            [title, ...search].some((text) =>
              text.toLowerCase().includes(needle),
            ),
          )
          .map(({ id, title, preview }) => ({
            label: title,
            value: id,
            description: preview,
          }));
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
      if (current) {
        this.#run(value);
      } else {
        this.#current = this.#find(value);
        this.#selected = value;
        this.#list = this.#build();
      }
    };
    return list;
  }

  #target() {
    return this.#current ?? this.#find(this.#list.getSelectedItem()?.value);
  }

  #refresh() {
    const items = this.#items();
    if (items === this.#source) {
      return;
    }
    this.#source = items;
    let selected = this.#list.getSelectedItem()?.value;
    if (this.#current) {
      this.#current = this.#find(this.#current.id);
      if (!this.#current) {
        selected = this.#selected;
      }
    }
    this.#list = this.#build(selected);
  }

  #run(key: string) {
    const action = this.#target()
      ?.actions()
      .find((item) => item.key === key);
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
        this.#query = withoutLast(this.#query);
      } else if (printable(data)) {
        this.#query += printable(data);
      } else {
        this.#list.handleInput(data);
        return;
      }
      this.#list = this.#build();
    } else if (key === 'Y' && this.#current) {
      this.#run(this.#current.copyAll);
    } else if (key === ' ') {
      const target = this.#target();
      if (target) {
        this.#close(target.id);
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
      ? s.title(this.#current.title) + dot + s.meta(this.#current.preview)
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
