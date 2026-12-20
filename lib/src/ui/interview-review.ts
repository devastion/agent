import type { Keybinding } from '@earendil-works/pi-tui';
import { cleanText, displayLabel } from './display-label.ts';
import { frame, frameRows, innerWidth } from './frame.ts';
import type {
  ChoiceQuestion,
  InterviewResult,
  Question,
  Review,
} from './interview-types.ts';
import { fit, wrapLines } from './layout.ts';
import type { OverlayEnv, OverlayView } from './overlay.ts';
import { scrollOffset } from './scroll.ts';

export function reviewChoice(
  env: OverlayEnv,
  question: Question & ChoiceQuestion,
  review: Review,
  done: (result: InterviewResult) => void,
): OverlayView {
  let original = false;
  let selected = 0;
  let offset = 0;
  let bodyRows = 1;
  let displayed:
    | { selected: number; offset: number; rows: number; columns: number }
    | undefined;
  const choices = question.options.map(({ label }) => displayLabel(label));

  return {
    capturesViewportInput: true,
    invalidate() {
      displayed = undefined;
    },
    render(width) {
      const height = env.rows();
      displayed = undefined;
      if (width <= 0) {
        return [];
      }
      if (height < 2) {
        return [fit('Resize to review', width)];
      }
      const framed = width >= 7 && height >= 4;
      const room = framed ? innerWidth(width) : width;
      const available = height - (framed ? frameRows : 0);
      const options = original
        ? ['Back to draft']
        : [...choices, 'Show original'];
      const menuRows = Math.min(options.length, Math.max(0, available - 1));
      const menuStart = scrollOffset(0, selected, menuRows, options.length);
      const text = cleanText(
        original ? review.original : question.prompt,
      ).replaceAll('\t', '  ');
      const lines = wrapLines(text, room);
      const key = (id: Keybinding) => env.keys.getKeys(id)[0] ?? '';
      const scroll = `${key('tui.select.pageUp')}/${key('tui.select.pageDown')} scroll`;
      const keys = `${key('tui.select.confirm')} choose  ${key('tui.select.cancel')} cancel`;
      const hints = wrapLines(`${scroll}  ${keys}`, room).slice(
        0,
        Math.max(0, available - menuRows - 1),
      );
      bodyRows = available - menuRows - hints.length;
      offset = Math.max(0, Math.min(offset, lines.length - bodyRows));
      displayed = {
        selected,
        offset,
        rows: height,
        columns: env.terminal().columns,
      };
      const body = [
        ...lines.slice(offset, offset + bodyRows),
        ...options
          .slice(menuStart, menuStart + menuRows)
          .map((label, index) => {
            const active = selected === menuStart + index;
            const row = fit(`${active ? '> ' : '  '}${label}`, room);
            return active ? env.theme.fg('accent', row) : row;
          }),
        ...hints.map((line) => env.theme.fg('muted', line)),
      ];
      return framed
        ? frame(env.theme, width, body, {
            title: original ? 'Original input' : review.title,
            scroll: { first: 0, offset, rows: bodyRows, total: lines.length },
          })
        : body;
    },
    handleInput(data) {
      const matches = (id: Keybinding) => env.keys.matches(data, id);
      if (matches('tui.select.cancel')) {
        done({ status: 'cancelled' });
        return;
      }
      if (
        !displayed ||
        env.rows() !== displayed.rows ||
        env.terminal().columns !== displayed.columns
      ) {
        env.redraw();
        return;
      }
      if (matches('tui.select.pageUp')) {
        offset -= Math.max(1, bodyRows - 1);
      } else if (matches('tui.select.pageDown')) {
        offset += Math.max(1, bodyRows - 1);
      } else if (matches('tui.select.up') || matches('tui.select.down')) {
        const direction = matches('tui.select.up') ? -1 : 1;
        selected = Math.max(
          0,
          Math.min(selected + direction, original ? 0 : choices.length),
        );
      } else if (
        matches('tui.select.confirm') &&
        displayed.selected === selected &&
        displayed.offset === offset
      ) {
        const option = original ? undefined : question.options[selected];
        if (option) {
          done({
            status: 'submitted',
            answers: [
              {
                questionId: question.id,
                kind: 'answered',
                values: [{ kind: 'option', optionId: option.id }],
              },
            ],
          });
          return;
        }
        original = !original;
        displayed = undefined;
        selected = 0;
        offset = 0;
      }
      env.redraw();
    },
  };
}
