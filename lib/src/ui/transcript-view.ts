import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  renderFakeCursor,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import { ruleLine, ruleRoom } from './frame.ts';
import { joinFitting } from './layout.ts';
import { modeBadge } from './mode-badge.ts';
import { styles } from './style.ts';
import { glyphs } from './tokens.ts';

export interface TranscriptRow {
  characters: Iterable<{ offset: number; text: string }>;
  folded: boolean;

  cursor?: number | undefined;
  end: number;
  selected: (offset: number) => boolean;
}

function transcriptRow(row: TranscriptRow, paint: (text: string) => string) {
  let display = row.folded ? glyphs().fold : ' ';
  for (const { offset, text } of row.characters) {
    const cell = text === '\t' ? ' '.repeat(visibleWidth(text)) : text;
    display +=
      offset === row.cursor
        ? renderFakeCursor(cell)
        : row.selected(offset)
          ? paint(cell)
          : cell;
  }
  return row.end === row.cursor ? display + renderFakeCursor(' ') : display;
}

export function transcriptView(
  theme: Theme,
  width: number,
  height: number,
  {
    mode,
    current,
    total,
    rows,
    paint,
  }: {
    mode: string;

    current: number;
    total: number;

    rows: ReadonlyArray<TranscriptRow | undefined>;
    paint: (text: string) => string;
  },
) {
  const g = glyphs();
  const s = styles(theme);
  const room = ruleRoom(width, 2);
  const badge = modeBadge(theme, mode);
  const position = current === -1 ? '' : s.meta(` ${current + 1} / ${total}`);
  const state =
    visibleWidth(badge + position) <= room - 4 ? badge + position : badge;
  const hint = (key: string, action: string, priority: number) => ({
    text: `${s.accent(key)} ${s.meta(action)}`,
    priority,
  });
  const output = [
    ruleLine(theme, width, {
      left: s.title(
        visibleWidth(`Vim transcript${state}`) <= room
          ? 'Vim transcript'
          : 'Vim',
      ),
      right: state,
    }),
  ];
  for (const [index, row] of rows.entries()) {
    output.push(
      row
        ? transcriptRow(row, paint)
        : index === 0 && total === 0
          ? s.meta(' No conversation text')
          : '',
    );
  }
  output.push(
    ruleLine(theme, width, {
      left: joinFitting(
        [
          hint('Esc', 'close', 3),
          hint('ga', 'actions', 3),
          hint('gA', 'browse', 2),
          hint('za', 'fold', 1),
          hint('[ ] c/t/u/a', 'jump', 1),
          hint('Ctrl+C', 'interrupt', 1),
        ],
        ruleRoom(width),
        s.chrome(` ${g.dot} `),
      ),
    }),
  );
  return output.slice(0, height).map((line) => {
    const display = truncateToWidth(line, width, '');
    return display + ' '.repeat(Math.max(0, width - visibleWidth(display)));
  });
}
