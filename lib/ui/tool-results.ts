import type { AgentToolResult, Theme } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import { sanitizeTerminalText } from './display-text.ts';
import { fit, wrapLines } from './text-layout.ts';
import { styles } from './text-styles.ts';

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

export function indentedLines(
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
