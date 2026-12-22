import type { KeyId } from '@earendil-works/pi-tui';
import { Input, matchesKey } from '@earendil-works/pi-tui';
import { cleanText, displayLabel } from './display-label.ts';
import { frame, innerWidth } from './frame.ts';
import {
  columns,
  fit,
  wrapLines,
  joinFitting,
  split,
  spread,
} from './layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost, OverlayView } from './overlay.ts';
import { scrollOffset } from './scroll.ts';
import { styles } from './style.ts';

export interface SkillBrowserAction {
  requiresReview?: boolean;
  label: string;
  run(): void;
}

export interface SkillBrowserItem extends SkillBrowserAction {
  detail?: string;
  checked?: () => boolean;
}

export interface SkillBrowserPage {
  vim?: boolean;
  title: string;
  summary?: string | undefined;
  text?: string;
  badge?: () => string;
  items?: ReadonlyArray<SkillBrowserItem>;
  actions?: ReadonlyArray<SkillBrowserAction>;
  input?: {
    placeholder: string;
    value: string;
    submit(this: void, value: string): void;
  };
  shortcuts?: ReadonlyArray<SkillBrowserAction & { key: KeyId; hint: string }>;
  close?(): void;
  locked?: boolean;
}

export interface SkillBrowser {
  push(page: SkillBrowserPage): void;
  replace(page: SkillBrowserPage): void;
  back(): void;
  reset(page: SkillBrowserPage): void;
  current(page: SkillBrowserPage): boolean;
  close(reload?: boolean): void;
}

function wrap(text: string, width: number) {
  return cleanText(text)
    .replaceAll('\t', '    ')
    .split('\n')
    .flatMap((line) => (width > 0 ? wrapLines(line, width) : ['']));
}

export function openSkillBrowser(
  host: OverlayHost,
  start: (browser: SkillBrowser) => SkillBrowserPage,
): Promise<boolean> {
  return overlay(
    host,
    { size: overlaySizes.viewer, focus: true, fallback: false },
    (env, done) => {
      const stack: Array<{
        page: SkillBrowserPage;
        input: Input | undefined;
        index: number;
        offset: number;
        scroll: number;
        action: number;
        wrapped?: { width: number; lines: Array<string> };
      }> = [];
      let focused = false;
      let disposed = false;
      let pageSize = 1;
      let displayed:
        | {
            page: SkillBrowserPage;
            action: number;
            columns: number;
            rows: number;
            scroll: number;
          }
        | undefined;
      const active = () => stack.at(-1);
      const remove = () => stack.pop()?.page.close?.();
      const browser: SkillBrowser = {
        push(page) {
          displayed = undefined;
          const input = page.input
            ? new Input({
                placeholder: page.input.placeholder,
                placeholderStyle: styles(env.theme).meta,
                prompt: '› ',
              })
            : undefined;
          if (input && page.input) {
            input.setValue(page.input.value);
            input.onSubmit = page.input.submit;
          }
          stack.push({
            page,
            input,
            index: 0,
            offset: 0,
            scroll: 0,
            action: page.items?.length ? -1 : 0,
          });
          env.redraw();
        },
        replace(page) {
          remove();
          browser.push(page);
        },
        back() {
          displayed = undefined;
          if (stack.length > 1) {
            remove();
            env.redraw();
          } else {
            browser.close();
          }
        },
        reset(page) {
          while (stack.length) {
            remove();
          }
          browser.push(page);
        },
        current: (page) => !disposed && active()?.page === page,
        close: (reload = false) => done(reload),
      };
      browser.push(start(browser));

      function render(width: number) {
        displayed = undefined;
        const current = active();
        if (!current) {
          return [];
        }
        const { page, input, index, action } = current;
        const style = styles(env.theme);
        const room = innerWidth(width);
        const rows = env.rows();
        const available = Math.max(1, rows - 2);
        const hints = joinFitting(
          [
            {
              text: input
                ? 'Enter submit'
                : page.items || page.actions?.length
                  ? 'Enter select'
                  : '',
              compact: 'Enter',
              priority: 2,
            },
            {
              text: page.items?.some((item) => item.checked)
                ? 'Space mark'
                : '',
              priority: 2,
            },
            {
              text: page.items || page.text ? '↑↓ scroll' : '',
              compact: '↑↓',
              priority: 1,
            },
            {
              text:
                page.actions && (page.items || page.actions.length > 1)
                  ? 'Tab actions'
                  : '',
              compact: 'Tab',
              priority: 2,
            },
            {
              text: page.locked
                ? ''
                : stack.length > 1
                  ? 'Esc back'
                  : 'Esc close',
              priority: 3,
            },
          ],
          Math.max(0, width - 6),
          '  ',
        );
        const shortcuts = page.shortcuts
          ?.map(({ hint, label }) => `${hint} ${label}`)
          .join('  ');
        const summary = page.summary ? wrap(page.summary, room) : [];
        const actions = page.actions ?? [];
        const actionLabel = (index: number) => {
          const label = actions[index]?.label ?? '';
          return index === action
            ? style.accent(`[ ${label} ]`)
            : style.meta(label);
        };
        const actionLines = actions.length
          ? [
              room >= 57
                ? actions.map((_, at) => actionLabel(at)).join('   ')
                : actionLabel(action),
            ]
          : [];
        if (input) {
          input.focused = focused;
        }
        const header = [
          ...(input ? input.render(room) : []),
          ...(shortcuts ? wrap(shortcuts, room) : []),
          ...summary,
        ];
        const itemRows = room >= 61 ? 1 : 2;
        const budget = Math.max(1, available - actionLines.length);
        const fixed = header.slice(
          0,
          page.items || page.text ? Math.min(3, budget - 1) : budget,
        );
        pageSize = Math.max(1, budget - fixed.length);
        let body: Array<string> = [];
        let scroll:
          | { first: number; rows: number; offset: number; total: number }
          | undefined;

        if (page.items?.length) {
          const stride = pageSize >= itemRows ? itemRows : 1;
          const count = Math.max(1, Math.floor(pageSize / stride));
          current.offset = scrollOffset(
            current.offset,
            index,
            count,
            page.items.length,
          );
          body = page.items
            .slice(current.offset, current.offset + count)
            .flatMap((item, at) => {
              const selected = index === current.offset + at;
              const marker = selected ? '› ' : '  ';
              const check = item.checked
                ? item.checked()
                  ? '[x] '
                  : '[ ] '
                : '';
              const label = displayLabel(item.label);
              const title =
                marker + check + (selected ? style.accent(label) : label);
              const detail = item.detail
                ? style.meta(displayLabel(item.detail))
                : '';
              if (stride === 2) {
                return [title, '  ' + detail];
              }
              if (detail && room >= 61) {
                const [left, right] = split(room, 0.48, 2);
                return columns(
                  [
                    { lines: [fit(title, left)], width: left },
                    { lines: [detail], width: right },
                  ],
                  '  ',
                );
              }
              return [title];
            });
          scroll = {
            first: fixed.length,
            rows: body.length,
            offset: current.offset * stride,
            total: page.items.length * stride,
          };
        } else if (page.text) {
          if (current.wrapped?.width !== room) {
            current.wrapped = { width: room, lines: wrap(page.text, room) };
          }
          const { lines } = current.wrapped;
          current.scroll = Math.max(
            0,
            Math.min(current.scroll, lines.length - pageSize),
          );
          body = lines.slice(current.scroll, current.scroll + pageSize);
          scroll = {
            first: fixed.length,
            rows: body.length,
            offset: current.scroll,
            total: lines.length,
          };
        }

        if (actions[action]?.requiresReview && (room < 24 || available < 2)) {
          return [fit('Resize to review', width)];
        }
        displayed = {
          page,
          action,
          columns: env.terminal().columns,
          rows,
          scroll: current.scroll,
        };
        const content = [...fixed, ...body, ...actionLines].slice(0, available);
        if (rows < 3) {
          const condensed = input
            ? header[0]
            : (actionLines[0] ?? content.at(-1));
          return condensed ? [spread(condensed, '', width)] : [];
        }
        if (available === 1 && actionLines.length && action >= 0) {
          return frame(env.theme, width, actionLines, {
            title: page.title,
            footer: hints,
          });
        }
        return frame(env.theme, width, content, {
          title: page.title,
          footer: hints,
          ...(page.badge ? { badge: page.badge() } : null),
          ...(scroll ? { scroll } : null),
        });
      }

      return {
        capturesViewportInput: true,
        get focused() {
          return focused;
        },
        set focused(value) {
          focused = value;
        },
        render,
        invalidate() {
          displayed = undefined;
          active()?.input?.invalidate();
        },
        dispose() {
          disposed = true;
          while (stack.length) {
            remove();
          }
        },
        handleInput(data: string) {
          const current = active();
          if (!current || current.page.locked) {
            return;
          }
          const { page, input } = current;
          const { keys } = env;
          const itemCount = page.items?.length ?? 0;
          const controls = page.actions?.length ?? 0;
          const shortcut = page.shortcuts?.find(({ key }) =>
            matchesKey(data, key),
          );
          if (
            (page.vim && data === 'q') ||
            keys.matches(data, 'tui.select.cancel')
          ) {
            browser.back();
          } else if (shortcut) {
            shortcut.run();
          } else if (
            controls &&
            (matchesKey(data, 'tab') || matchesKey(data, 'shift+tab'))
          ) {
            const next = matchesKey(data, 'tab') ? 1 : -1;
            const choices = controls + (itemCount ? 1 : 0);
            current.action =
              ((current.action + next + (itemCount ? 1 : 0) + choices) %
                choices) -
              (itemCount ? 1 : 0);
          } else if (
            !input &&
            ((page.vim && (data === 'j' || data === 'k')) ||
              keys.matches(data, 'tui.select.up') ||
              keys.matches(data, 'tui.select.down'))
          ) {
            const step =
              (page.vim && data === 'k') || keys.matches(data, 'tui.select.up')
                ? -1
                : 1;
            if (itemCount) {
              current.index = Math.max(
                0,
                Math.min(itemCount - 1, current.index + step),
              );
              current.action = -1;
            } else {
              current.scroll = Math.max(0, current.scroll + step);
            }
          } else if (
            !input &&
            page.text &&
            (keys.matches(data, 'tui.select.pageUp') ||
              keys.matches(data, 'tui.select.pageDown'))
          ) {
            current.scroll = Math.max(
              0,
              current.scroll +
                (keys.matches(data, 'tui.select.pageUp')
                  ? -pageSize
                  : pageSize),
            );
          } else if (!input && matchesKey(data, 'space')) {
            const item = page.items?.[current.index];
            if (item?.checked) {
              item.run();
            }
          } else if (keys.matches(data, 'tui.select.confirm')) {
            if (input) {
              page.input?.submit(input.getValue());
            } else if (current.action >= 0 && controls) {
              const action = page.actions?.[current.action];
              if (
                !action?.requiresReview ||
                (displayed?.page === page &&
                  displayed.action === current.action &&
                  displayed.rows === env.rows() &&
                  displayed.columns === env.terminal().columns &&
                  displayed.scroll === current.scroll)
              ) {
                action?.run();
              }
            } else {
              page.items?.[current.index]?.run();
            }
          } else {
            input?.handleInput(data);
          }
          env.redraw();
        },
      } satisfies OverlayView;
    },
  );
}
