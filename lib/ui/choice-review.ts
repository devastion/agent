import type { Keybinding } from '@earendil-works/pi-tui';
import { renderStateGuard } from './render-state-guard.ts';
import { sanitizeTerminalText, displayLabel } from './display-text.ts';
import { frame, frameRows, frameInnerWidth } from './frame.ts';
import type {
  ChoiceQuestion,
  InterviewResult,
  InterviewQuestion,
  ChoiceReview,
} from './interview-types.ts';
import { fit, joinFitting, wrapLines } from './text-layout.ts';
import type { OverlayEnv, OverlayView } from './overlay.ts';
import { scrollOffset } from './scroll-window.ts';
import { glyphs } from './glyphs-and-thresholds.ts';

const keyNames: Partial<Record<string, string>> = {
  enter: 'Enter',
  escape: 'Esc',
  pageUp: 'PgUp',
  pageDown: 'PgDn',
};

export function reviewChoice(
  env: OverlayEnv,
  question: InterviewQuestion & ChoiceQuestion,
  review: ChoiceReview,
  done: (result: InterviewResult) => void,
): OverlayView {
  let original = false;
  let selected = 0;
  let offset = 0;
  let bodyRows = 1;
  const guard = renderStateGuard<{ selected: number; offset: number }>(env);
  const confirming = review.original === undefined;
  const choices = [
    ...question.options.map(({ label }) => displayLabel(label)),
    ...(confirming ? [] : ['Show original']),
  ];

  function keyName(id: Keybinding) {
    const name = env.keys.getKeys(id)[0] ?? '';
    return keyNames[name] ?? name;
  }

  function confirmHints(width: number, scrolls: boolean) {
    return joinFitting(
      [
        { text: `${keyName('tui.select.confirm')} choose`, priority: 1 },
        { text: `${keyName('tui.select.cancel')} cancel`, priority: 2 },
        {
          text: scrolls
            ? `${keyName('tui.select.pageUp')}/${keyName('tui.select.pageDown')} scroll`
            : '',
        },
      ],
      width,
      '   ',
    );
  }

  return {
    capturesViewportInput: true,
    invalidate() {
      guard.clear();
    },
    render(width) {
      const height = env.rows();
      guard.clear();
      if (width <= 0) {
        return [];
      }
      if (height < 2) {
        return [fit('Resize to review', width)];
      }
      const framed = width >= 7 && height >= 4;
      const room = framed ? frameInnerWidth(width) : width;
      const available = height - (framed ? frameRows : 0);
      const options = original ? ['Back to draft'] : choices;
      const menuRows = Math.min(options.length, Math.max(0, available - 1));
      const menuStart = scrollOffset(0, selected, menuRows, options.length);
      const text = sanitizeTerminalText(
        original ? (review.original ?? '') : question.prompt,
      ).replaceAll('\t', '  ');
      const lines = wrapLines(text, room);
      const key = (id: Keybinding) => env.keys.getKeys(id)[0] ?? '';
      const scroll = `${key('tui.select.pageUp')}/${key('tui.select.pageDown')} scroll`;
      const keys = `${key('tui.select.confirm')} choose  ${key('tui.select.cancel')} cancel`;
      const hints = confirming
        ? []
        : wrapLines(`${scroll}  ${keys}`, room).slice(
            0,
            Math.max(0, available - menuRows - 1),
          );
      bodyRows = available - menuRows - hints.length;
      offset = Math.max(0, Math.min(offset, lines.length - bodyRows));
      guard.show({ selected, offset });
      const body = [
        ...lines.slice(offset, offset + bodyRows),
        ...options
          .slice(menuStart, menuStart + menuRows)
          .map((label, index) => {
            const active = selected === menuStart + index;
            const marker = confirming ? glyphs().marker : '>';
            const row = fit(`${active ? marker : ' '} ${label}`, room);
            return active ? env.theme.fg('accent', row) : row;
          }),
        ...hints.map((line) => env.theme.fg('muted', line)),
      ];
      return framed
        ? frame(env.theme, width, body, {
            title: original ? 'Original input' : review.title,
            scroll: { first: 0, offset, rows: bodyRows, total: lines.length },
            ...(confirming
              ? { footer: confirmHints(width - 6, lines.length > bodyRows) }
              : null),
          })
        : body;
    },
    handleInput(data) {
      const matches = (id: Keybinding) => env.keys.matches(data, id);
      if (matches('tui.select.cancel')) {
        done({ status: 'cancelled' });
        return;
      }
      if (!guard.current()) {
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
          Math.min(selected + direction, original ? 0 : choices.length - 1),
        );
      } else if (
        matches('tui.select.confirm') &&
        guard.shows({ selected, offset })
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
        guard.clear();
        selected = 0;
        offset = 0;
      }
      env.redraw();
    },
  };
}
