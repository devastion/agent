import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Input, matchesKey } from '@earendil-works/pi-tui';
import type { Keybinding } from '@earendil-works/pi-tui';
import { renderStateGuard } from './render-state-guard.ts';
import { sanitizeTerminalText, displayLabel } from './display-text.ts';
import { frame, frameRows, frameInnerWidth } from './frame.ts';
import { fit, wrapLines } from './text-layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayEnv, OverlayHost, OverlayView } from './overlay.ts';
import { scrollOffset } from './scroll-window.ts';
import { queueUserDialog } from './dialog-queue.ts';

import type {
  InterviewAnswer,
  InterviewResult,
  InterviewQuestion,
  ChoiceReview,
  AnswerValue,
} from './interview-types.ts';
import { reviewChoice } from './choice-review.ts';

type Page = {
  question: InterviewQuestion;
  selected: Set<string>;
  text: string;
  custom: string;
  answer?: InterviewAnswer;
};

type Action = { label: string; run: () => void };

export function answerLabel({
  question,
  answer,
}: {
  question: InterviewQuestion;
  answer?: InterviewAnswer | undefined;
}): string {
  if (answer?.kind !== 'answered') {
    return answer ? 'Skipped' : 'Unanswered';
  }
  return answer.values
    .map((value) => {
      if (value.kind !== 'option') {
        const text = displayLabel(value.text);
        return value.kind === 'custom' ? `Custom: ${text}` : text;
      }
      const option =
        question.kind === 'text'
          ? undefined
          : question.options.find(({ id }) => id === value.optionId);
      return displayLabel(option?.label ?? value.optionId);
    })
    .join('\n');
}

export function createInterview(
  env: Pick<OverlayEnv, 'theme' | 'keys' | 'rows' | 'terminal' | 'redraw'>,
  questions: ReadonlyArray<InterviewQuestion>,
  done: (result: InterviewResult) => void,
): OverlayView {
  const pages = questions.map((question): Page => ({
    question,
    selected: new Set(),
    text: '',
    custom: '',
  }));
  let index = 0;
  let editing = false;
  let input: Input | undefined;
  let focused = false;
  let selected = 0;
  let offset = 0;
  let totalRows = 0;
  let bodyRows = 1;
  const guard = renderStateGuard<{
    selected: number;
    offset: number;
    visible: boolean;
  }>(env);
  let reveal = false;
  let warning = '';

  function show(next: number, action = 0) {
    index = next;
    selected = action;
    offset = 0;
    guard.clear();
    reveal = action !== 0;
    warning = '';
    input = undefined;
    const page = pages[index];
    if (page?.question.kind === 'text') {
      startInput(page.text, (text) => {
        page.text = text;
        if (text) {
          record(page, [{ kind: 'text', text }]);
        } else {
          warning = 'Enter an answer.';
        }
      });
    }
  }

  function startInput(value: string, submit: (value: string) => void) {
    guard.clear();
    input = new Input();
    input.focused = focused;
    input.setValue(value);
    input.onSubmit = (value) => submit(displayLabel(value));
    offset = 0;
    warning = '';
  }

  function leaveQuestion() {
    if (editing) {
      editing = false;
      show(pages.length, index);
    } else {
      show(index + 1);
    }
  }

  function record(page: Page, values?: Array<AnswerValue>) {
    const questionId = page.question.id;
    page.answer = values
      ? { questionId, kind: 'answered', values }
      : { questionId, kind: 'skipped' };
    leaveQuestion();
  }

  function back(page: Page | undefined) {
    if (page && input) {
      if (page.question.kind !== 'text') {
        input = undefined;
        guard.clear();
        reveal = true;
        warning = '';
        return;
      }
      page.text = input.getValue();
    }
    if (editing) {
      leaveQuestion();
    } else if (index > 0) {
      show(index - 1);
    }
  }

  function actions(page: Page | undefined): Array<Action> {
    if (!page) {
      const editActions = pages.map((item, position) => ({
        label: `${position + 1}. ${sanitizeTerminalText(item.question.prompt)}\n${answerLabel(item)}`,
        run() {
          editing = true;
          show(position);
        },
      }));
      return [
        ...editActions,
        {
          label: 'Submit answers',
          run() {
            const answers = pages.flatMap(({ answer }) =>
              answer ? [answer] : [],
            );
            if (answers.length === pages.length) {
              done({ status: 'submitted', answers });
            }
          },
        },
      ];
    }
    const { question } = page;
    if (input || question.kind === 'text') {
      return [];
    }
    const multiple = question.kind === 'multiple';
    const result = question.options.map(({ id, label }): Action => {
      const chosen = page.selected.has(id);
      const mark = multiple ? (chosen ? '[x]' : '[ ]') : chosen ? '(*)' : '( )';
      const recommendation =
        id === question.recommendedOptionId ? ' (recommended)' : '';
      return {
        label: `${mark} ${displayLabel(label)}${recommendation}`,
        run() {
          if (!multiple) {
            page.selected.clear();
            page.selected.add(id);
            page.custom = '';
            record(page, [{ kind: 'option', optionId: id }]);
          } else if (chosen) {
            page.selected.delete(id);
          } else {
            page.selected.add(id);
          }
        },
      };
    });
    if (question.allowCustom) {
      result.push({
        label: page.custom
          ? `Custom: ${displayLabel(page.custom)}`
          : 'Enter a custom answer',
        run() {
          startInput(page.custom, (text) => {
            if (multiple) {
              if (!text && !page.custom) {
                warning = 'Enter a custom answer.';
                return;
              }
              page.custom = text;
              input = undefined;
              guard.clear();
              reveal = true;
              warning = '';
            } else if (text) {
              page.custom = text;
              page.selected.clear();
              record(page, [{ kind: 'custom', text }]);
            } else {
              warning = 'Enter a custom answer.';
            }
          });
        },
      });
    }
    if (multiple) {
      result.push({
        label: 'Continue',
        run() {
          const values: Array<AnswerValue> = question.options
            .filter(({ id }) => page.selected.has(id))
            .map(({ id }) => ({ kind: 'option', optionId: id }));
          if (page.custom) {
            values.push({ kind: 'custom', text: page.custom });
          }
          if (values.length) {
            record(page, values);
          } else {
            warning = 'Choose at least one answer.';
          }
        },
      });
    }
    return result;
  }

  function key(id: Keybinding) {
    return env.keys.getKeys(id)[0] ?? '';
  }

  function help(page: Page | undefined) {
    const hints = input
      ? [`${key('tui.input.submit')} save`]
      : [
          `${key('tui.select.up')}/${key('tui.select.down')} move`,
          `${key('tui.select.confirm')} ${page ? 'choose' : 'edit or submit'}`,
        ];
    if (index > 0 || editing || (input && page?.question.kind !== 'text')) {
      hints.push('shift+tab back');
    }
    if (page?.question.optional) {
      hints.push('alt+s skip');
    }
    hints.push(`${key('tui.select.cancel')} cancel`);
    return hints;
  }

  show(0);
  return {
    capturesViewportInput: true,
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      if (input) {
        input.focused = value;
      }
    },
    invalidate() {
      guard.clear();
      input?.invalidate();
    },
    render(width) {
      guard.clear();
      if (width <= 0) {
        return [];
      }
      const page = pages[index];
      const question = page?.question;
      const height = env.rows();
      if (height < 2) {
        return [fit('Resize to answer', width)];
      }
      const framed = width >= 7 && height >= 4;
      const room = framed ? frameInnerWidth(width) : width;
      const title = page
        ? `Question ${index + 1}/${pages.length}`
        : 'Review answers';
      const text = question
        ? sanitizeTerminalText(question.prompt).replaceAll('\t', '  ')
        : '';
      const lines = text ? wrapLines(text, room) : [];
      if (input && question?.kind !== 'text') {
        lines.push(
          ...wrapLines(
            question?.kind === 'multiple' && page?.custom
              ? 'Custom answer (empty clears it)'
              : 'Custom answer',
            room,
          ),
        );
      }
      const entries = actions(page);
      let selectedRow: number | undefined;
      for (const [position, { label }] of entries.entries()) {
        const active = selected === position;
        const prefix = room > 2 ? (active ? '> ' : '  ') : '';
        const start = lines.length;
        for (const [row, line] of wrapLines(
          label.replaceAll('\t', '  '),
          room - prefix.length,
        ).entries()) {
          const decorated = `${row === 0 ? prefix : ' '.repeat(prefix.length)}${line}`;
          lines.push(active ? env.theme.fg('accent', decorated) : decorated);
        }
        if (active) {
          selectedRow = start;
        }
      }
      totalRows = lines.length;
      const entry = input?.render(room) ?? [];
      const available = height - (framed ? frameRows : 0) - entry.length;
      const message = warning ? wrapLines(warning, room) : [];
      const controls = help(page);
      const helpLines = (scroll: boolean) =>
        wrapLines(
          [
            ...controls,
            ...(scroll
              ? [
                  `${key('tui.select.pageUp')}/${key('tui.select.pageDown')} scroll`,
                ]
              : []),
          ].join('  '),
          room,
        );
      const hints = helpLines(
        totalRows >
          Math.max(1, available - message.length - helpLines(false).length),
      );
      const footer = [
        ...message.map((line) => env.theme.fg('warning', line)),
        ...hints.map((line) => env.theme.fg('muted', line)),
      ].slice(0, Math.max(0, available - 1));
      bodyRows = Math.max(0, available - footer.length);
      if (reveal && selectedRow !== undefined) {
        offset = scrollOffset(offset, selectedRow, bodyRows, totalRows);
      }
      reveal = false;
      offset = Math.max(0, Math.min(offset, totalRows - bodyRows));
      guard.show({
        selected,
        offset,
        visible:
          selectedRow !== undefined &&
          selectedRow >= offset &&
          selectedRow < offset + bodyRows,
      });
      const body = [
        ...lines.slice(offset, offset + bodyRows),
        ...entry,
        ...footer,
      ];
      if (!framed) {
        return body;
      }
      return frame(env.theme, width, body, {
        title,
        scroll: { first: 0, offset, rows: bodyRows, total: totalRows },
      });
    },
    handleInput(data) {
      const matches = (id: Keybinding) => env.keys.matches(data, id);
      const page = pages[index];
      if (matches('tui.select.cancel')) {
        done({ status: 'cancelled' });
        return;
      }
      if (!guard.current()) {
        env.redraw();
        return;
      }
      if (matchesKey(data, 'shift+tab')) {
        back(page);
      } else if (page?.question.optional && matchesKey(data, 'alt+s')) {
        record(page);
      } else if (matches('tui.select.pageUp')) {
        offset -= Math.max(1, bodyRows - 1);
      } else if (matches('tui.select.pageDown')) {
        offset += Math.max(1, bodyRows - 1);
      } else if (input) {
        warning = '';
        const active = input;
        const pasteStart = '\u001b[200~';
        const pasteEnd = '\u001b[201~';
        const end = data.startsWith(pasteStart)
          ? data.indexOf(pasteEnd, pasteStart.length)
          : -1;
        if (end !== -1) {
          const pasted = data
            .slice(pasteStart.length, end)
            .replaceAll(/\r\n?|\n|\p{Zl}|\p{Zp}/gu, ' ');
          active.handleInput(pasteStart + pasted + data.slice(end));
        } else {
          active.handleInput(data);
        }
        const value = active.getValue();
        const cleaned = sanitizeTerminalText(value).replaceAll(
          /[\p{Zl}\p{Zp}]/gu,
          ' ',
        );
        if (cleaned !== value) {
          active.setValue(cleaned);
        }
      } else {
        const entries = actions(page);
        if (matches('tui.select.up') || matches('tui.select.down')) {
          const direction = matches('tui.select.up') ? -1 : 1;
          selected = Math.max(
            0,
            Math.min(selected + direction, entries.length - 1),
          );
          reveal = true;
          warning = '';
        } else if (
          matches('tui.select.confirm') ||
          (page?.question.kind === 'multiple' &&
            selected < page.question.options.length &&
            matchesKey(data, 'space'))
        ) {
          if (guard.shows({ selected, offset, visible: true })) {
            entries[selected]?.run();
          } else {
            reveal = true;
          }
        }
      }
      env.redraw();
    },
  };
}

export function openInterview(
  host: OverlayHost,
  questions: ReadonlyArray<InterviewQuestion>,
  signal: AbortSignal,
  review?: ChoiceReview,
) {
  const question = questions.length === 1 ? questions[0] : undefined;
  return overlay<InterviewResult>(
    host,
    {
      size: overlaySizes.viewer,
      signal,
      fallback: { status: 'cancelled' },
      focus: true,
      blocked: review
        ? { kind: 'permission', message: review.title }
        : { kind: 'question', message: 'Waiting for answers' },
    },
    (env, done) =>
      review && question?.kind === 'single'
        ? reviewChoice(env, question, review, done)
        : createInterview(env, questions, done),
  );
}

export function askUser(
  context: ExtensionContext,
  questions: ReadonlyArray<InterviewQuestion>,
  signal: AbortSignal,
  review?: ChoiceReview,
) {
  return queueUserDialog(
    context,
    () => openInterview(context, questions, signal, review),
    signal,
  ).catch((error: unknown) => {
    if (signal.aborted) {
      return { status: 'cancelled' } as const;
    }
    throw error;
  });
}
