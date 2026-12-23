import type { AgentToolResult, Theme } from '@earendil-works/pi-coding-agent';
import { getKeybindings, Text } from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import { sanitizeTerminalText, displayLabel } from './display-text.ts';
import type { InterviewResult, InterviewQuestion } from './interview-types.ts';
import { answerLabel } from './interview.ts';
import { fit, wrapLines } from './text-layout.ts';
import { styles } from './text-styles.ts';
import { glyphs } from './glyphs-and-thresholds.ts';

const collapsedTasks = 10;

export function linesComponent(
  render: (width: number) => Array<string>,
): Component {
  return { render, invalidate() {} };
}

export function renderToolTitle(
  theme: Theme,
  title: string,
  detail: string,
  width: number,
) {
  const s = styles(theme);
  const heading = theme.style(title, { fg: 'toolTitle', bold: true });
  return width > 0
    ? [fit(detail ? `${heading} ${s.meta(detail)}` : heading, width)]
    : [];
}

export function renderToolText(
  theme: Theme,
  content: AgentToolResult<unknown>['content'],
  isError: boolean,
): Component {
  const text = content
    .map((item) => (item.type === 'text' ? item.text : ''))
    .join('\n');
  return new Text(
    theme.fg(isError ? 'error' : 'toolOutput', sanitizeTerminalText(text)),
    0,
    0,
  );
}

function indented(
  text: string,
  width: number,
  first: string,
  rest: string,
): Array<string> {
  const room = width - rest.length;
  return room < 1
    ? [fit(first, width)]
    : wrapLines(text, room).map((line, row) => (row ? rest : first) + line);
}

export function renderTaskList(
  theme: Theme,
  tasks: ReadonlyArray<{
    title: string;
    state: 'pending' | 'running' | 'parked' | 'completed' | 'cancelled';
  }>,
  width: number,
  expanded = false,
): Array<string> {
  if (width <= 0) {
    return [];
  }
  const s = styles(theme);
  const g = glyphs();
  const active = tasks.filter(
    ({ state }) => state !== 'cancelled' && state !== 'parked',
  );
  const parked = tasks.filter(({ state }) => state === 'parked').length;
  const done = active.filter(({ state }) => state === 'completed').length;
  const heading = renderToolTitle(
    theme,
    'Tasks',
    tasks.length
      ? `${done}/${active.length}${parked ? `, ${parked} parked` : ''}`
      : 'none yet',
    width,
  );
  const limit = expanded ? tasks.length : collapsedTasks;
  const open = tasks.findIndex(
    ({ state }) => state === 'pending' || state === 'running',
  );

  const first = Math.max(
    0,
    Math.min((open < 0 ? tasks.length : open) - 1, tasks.length - limit),
  );
  const rows = tasks.slice(first, first + limit).flatMap(({ title, state }) => {
    const box = {
      pending: g.box.off,
      running: `[${g.marker}]`,
      parked: '[=]',
      completed: g.box.on,
      cancelled: '[-]',
    }[state];
    const tone = {
      pending: 'text',
      running: 'accent',
      parked: 'warning',
      completed: 'muted',
      cancelled: 'dim',
    } as const;
    return indented(displayLabel(title), width, `${box} `, '    ').map((line) =>
      s.tone(tone[state], line),
    );
  });
  const hidden = tasks.length - Math.min(limit, tasks.length);
  const key = getKeybindings().getKeys('app.tools.expand')[0];
  return [
    ...heading,
    ...rows,
    ...(hidden
      ? [
          fit(
            s.meta(`+${hidden} more${key ? ` (${key} to expand)` : ''}`),
            width,
          ),
        ]
      : []),
  ];
}

export function renderAnswers(
  theme: Theme,
  questions: ReadonlyArray<InterviewQuestion>,
  result: InterviewResult,
  width: number,
  expanded = false,
): Array<string> {
  if (width <= 0) {
    return [];
  }
  const s = styles(theme);
  if (result.status === 'cancelled') {
    return [fit(s.tone('warning', 'Cancelled without answers'), width)];
  }
  return questions.flatMap((question) => {
    const prompt = sanitizeTerminalText(question.prompt)
      .replaceAll('\t', '  ')
      .trim();
    const lines = expanded
      ? wrapLines(prompt, width)
      : [fit(prompt.split('\n', 1)[0] ?? '', width)];
    const answer = result.answers.find(
      ({ questionId }) => questionId === question.id,
    );
    const answered = answer?.kind === 'answered';
    return [
      ...lines.map((line) => s.meta(line)),
      ...answerLabel({ question, answer })
        .split('\n')
        .flatMap((label) =>
          indented(
            label,
            width,
            answered ? `  ${glyphs().marker} ` : '    ',
            '    ',
          ).map((line) => s.tone(answered ? 'text' : 'muted', line)),
        ),
    ];
  });
}
