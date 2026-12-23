import { renderStateGuard } from './render-state-guard.ts';
import { sanitizeTerminalText, displayLabel } from './display-text.ts';
import { frame, frameRows, frameInnerWidth, ruleLine } from './frame.ts';
import { modalKey } from './key-input.ts';
import { fit, hardWrap, spread } from './text-layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost } from './overlay.ts';
import { scrollOffset } from './scroll-window.ts';
import { styles } from './text-styles.ts';
import type { Tone } from './text-styles.ts';
import { glyphs } from './glyphs.ts';

interface ListPanelRow {
  readonly id: number;
  readonly label: string;
  readonly detail: string;
  readonly tone: Tone;
}

interface ListPanelAction<Result> {
  readonly key: string;
  readonly hint: string;

  run(id: number): Result | undefined;
}

interface ListPanelOptions<Row extends ListPanelRow, Result> {
  readonly title: string;
  readonly empty: string;

  readonly textTitle: string;
  readonly noText: string;

  readonly startsAt: 'start' | 'end';
  readonly selected?: number | undefined;
  rows(): ReadonlyArray<Row>;
  text(row: Row): string;

  lineTones?(lines: ReadonlyArray<string>): ReadonlyArray<Tone | undefined>;
  actions(row: Row): ReadonlyArray<ListPanelAction<Result>>;

  onChange(listener: () => void): () => void;
}

export function openListPanel<Row extends ListPanelRow, Result>(
  host: OverlayHost,
  options: ListPanelOptions<Row, Result>,
): Promise<Result | undefined> {
  const { title, startsAt } = options;
  return overlay<Result | undefined>(
    host,
    { size: overlaySizes.viewer, focus: true, fallback: undefined },
    (env, done) => {
      let selected = options.selected ?? options.rows().at(-1)?.id;
      let offset = 0;

      let skipped = 0;
      let page = 1;
      const guard = renderStateGuard<{ id: number; keys: Array<string> }>(env);
      const release = options.onChange(env.redraw);

      const timer = setInterval(env.redraw, 1000);
      timer.unref();
      function move(step: number) {
        const rows = options.rows();
        const index = rows.findIndex(({ id }) => id === selected);
        const next = Math.max(0, Math.min(rows.length - 1, index + step));
        if (selected !== rows[next]?.id) {
          guard.clear();
        }
        selected = rows[next]?.id;
        skipped = 0;
      }
      function scroll(step: number) {
        skipped = Math.max(0, skipped + (startsAt === 'start' ? step : -step));
      }
      return {
        capturesViewportInput: true,
        dispose() {
          release();
          clearInterval(timer);
        },
        invalidate() {
          guard.clear();
        },
        render(width) {
          const room = env.rows() - frameRows;
          const inner = frameInnerWidth(width);
          const rows = options.rows();
          const cancel = env.keys.getKeys('tui.select.cancel')[0];
          const close = cancel ? `${cancel} close` : '';
          if (width < 30 || room < 5) {
            guard.clear();
            return width > 0
              ? [fit(`Resize to see ${title.toLowerCase()}`, width)]
              : [];
          }
          const s = styles(env.theme);
          const index = Math.max(
            0,
            rows.findIndex(({ id }) => id === selected),
          );
          const current = rows[index];
          selected = current?.id;
          if (!current) {
            guard.clear();
            return frame(env.theme, width, [s.meta(options.empty)], {
              title,
              footer: close,
            });
          }
          const size = Math.min(rows.length, Math.max(1, Math.floor(room / 3)));
          offset = scrollOffset(offset, index, size, rows.length);
          const list = rows.slice(offset, offset + size).map((row) => {
            const mark = row.id === current.id ? glyphs().marker : ' ';
            const label = `${mark} ${row.id}. ${displayLabel(row.label)}`;
            return spread(
              fit(label, Math.max(8, inner - row.detail.length - 1)),
              s.tone(row.tone, row.detail),
              inner,
            );
          });
          page = room - size - 1;
          const source = sanitizeTerminalText(options.text(current))
            .trimEnd()
            .replaceAll('\t', '    ')
            .split('\n');
          const tones = options.lineTones?.(source) ?? [];
          const lines = source.flatMap((line, number) => {
            const tone = tones[number];
            return hardWrap(line, inner).map((part) =>
              tone ? s.tone(tone, part) : part,
            );
          });
          skipped = Math.max(0, Math.min(skipped, lines.length - page));
          const start =
            startsAt === 'start'
              ? skipped
              : Math.max(0, lines.length - skipped - page);
          const end =
            startsAt === 'start' ? start + page : lines.length - skipped;
          const below = Math.max(0, lines.length - end);
          const shown = lines.slice(start, end);
          const actions = options.actions(current);
          guard.show({ id: current.id, keys: actions.map(({ key }) => key) });
          const hints = [
            'j/k select',
            'u/d scroll',
            ...actions.map(({ key, hint }) => `${key} ${hint}`),
            close,
          ];
          return frame(
            env.theme,
            width,
            [
              ...list,
              ruleLine(env.theme, inner, {
                left: s.meta(
                  below
                    ? `${options.textTitle}, ${below} lines below`
                    : options.textTitle,
                ),
              }),
              ...(shown.join('') ? shown : [s.meta(options.noText)]),
            ],
            { title, footer: hints.filter(Boolean).join('   ') },
          );
        },
        handleInput(data) {
          if (env.keys.matches(data, 'tui.select.cancel')) {
            done(undefined);
            return;
          }
          const key = modalKey(data);
          switch (key) {
            case 'q':
              done(undefined);
              return;
            case 'j':
              move(1);
              break;
            case 'k':
              move(-1);
              break;
            case 'pageUp':
            case 'u':
              scroll(-page);
              break;
            case 'pageDown':
            case 'd':
              scroll(page);
              break;
            default: {
              const shown = guard.current();
              if (!shown || shown.id !== selected) {
                break;
              }
              const row = options.rows().find(({ id }) => id === shown.id);
              if (!row) {
                break;
              }
              const actions = options.actions(row);
              if (
                actions.length !== shown.keys.length ||
                actions.some(
                  (action, index) => action.key !== shown.keys[index],
                )
              ) {
                break;
              }
              const action = actions.find((candidate) => candidate.key === key);
              const result = action?.run(row.id);
              if (result !== undefined) {
                done(result);
                return;
              }
            }
          }
          env.redraw();
        },
      };
    },
  );
}
