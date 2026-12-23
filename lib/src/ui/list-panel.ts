import { displayGuard } from './display-guard.ts';
import { cleanText, displayLabel } from './display-label.ts';
import { frame, frameRows, innerWidth, ruleLine } from './frame.ts';
import { modalKey } from './keys.ts';
import { fit, hardWrap, spread } from './layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost } from './overlay.ts';
import { scrollOffset } from './scroll.ts';
import { styles } from './style.ts';
import type { Tone } from './style.ts';
import { glyphs } from './tokens.ts';

interface ListPanelRow {
  readonly id: number;
  readonly label: string;
  readonly detail: string;
  readonly tone: Tone;
}

interface ListPanelAction<Result> {
  readonly key: string;
  readonly hint: string;
  /** Closes the panel if it returns a result. */
  run(id: number): Result | undefined;
}

interface ListPanelOptions<Row extends ListPanelRow, Result> {
  readonly title: string;
  readonly empty: string;
  /** Names the text below the list. */
  readonly textTitle: string;
  readonly noText: string;
  /** Text that grows is shown from its end, and follows new lines. */
  readonly startsAt: 'start' | 'end';
  readonly selected?: number | undefined;
  rows(): ReadonlyArray<Row>;
  text(row: Row): string;
  /** Colors for the lines of the text. */
  lineTones?(lines: ReadonlyArray<string>): ReadonlyArray<Tone | undefined>;
  actions(row: Row): ReadonlyArray<ListPanelAction<Result>>;
  /** Calls the listener after each change until the returned function runs. */
  onChange(listener: () => void): () => void;
}

/** Shows a list, with the text of the selected row below it. */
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
      // Lines between the shown part and the side where the text starts.
      let skipped = 0;
      let page = 1;
      const guard = displayGuard<{ id: number }>(env);
      const release = options.onChange(env.redraw);
      // Elapsed times change without an event.
      const timer = setInterval(env.redraw, 1000);
      timer.unref();
      function move(step: number) {
        const rows = options.rows();
        const index = rows.findIndex(({ id }) => id === selected);
        const next = Math.max(0, Math.min(rows.length - 1, index + step));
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
          const inner = innerWidth(width);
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
          const source = cleanText(options.text(current))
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
          guard.show({ id: current.id });
          const hints = [
            'j/k select',
            'u/d scroll',
            ...options
              .actions(current)
              .map(({ key, hint }) => `${key} ${hint}`),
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
              const row = options.rows().find(({ id }) => id === shown?.id);
              const action =
                row &&
                options.actions(row).find((candidate) => candidate.key === key);
              const result = row && action?.run(row.id);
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
