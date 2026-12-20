import type { Theme } from '@earendil-works/pi-coding-agent';
import type {
  Component,
  KeybindingsManager,
  TUI,
} from '@earendil-works/pi-tui';

import { divider, frame, ruleLine } from './frame.ts';
import { createInterview } from './interview.ts';
import { fit } from './layout.ts';
import { meter } from './meter.ts';
import { glyphs } from './tokens.ts';
import { gradient, statusMark, styles, usageTone } from './style.ts';

export interface SampleEnv {
  theme: Theme;
  keys: KeybindingsManager;
  tui: TUI;
  rows: () => number;
  redraw: () => void;
  done: () => void;
}

export interface Sample {
  name: string;
  state: string;
  unicode?: boolean;
  build(env: SampleEnv): Component;
}

function still(
  render: (width: number, env: SampleEnv) => ReadonlyArray<string>,
): Sample['build'] {
  return (env) => ({
    render: (width) => render(width, env),
    invalidate() {},
  });
}

const usage = [12.5, 78, 96.4];

function meters(theme: Theme, width: number): Array<string> {
  const s = styles(theme);
  const g = glyphs();
  return usage.map((percent) => {
    const tone = usageTone(percent);
    const label = s.tone(
      tone,
      `${g.icon.context}${percent.toFixed(1).padStart(4)}%`,
    );
    return fit(
      `${label}  ${meter(20, percent / 100, (text, on) => s.tone(on ? tone : 'dim', text))}`,
      width,
    );
  });
}

export const samples: ReadonlyArray<Sample> = [
  {
    name: 'Frame',
    state: 'Box',
    build: still((width, { theme }) =>
      frame(theme, width, ['A titled box.', divider, 'With a divider.'], {
        title: 'Title',
        badge: 'badge',
        footer: styles(theme).meta('footer'),
      }),
    ),
  },
  {
    name: 'Frame',
    state: 'Centred',
    build: still((width, { theme }) =>
      frame(theme, width, ['Centred content', 'in an untitled box'], {
        align: 'center',
      }),
    ),
  },
  {
    name: 'Frame',
    state: 'Bracket',
    build: still((width, { theme }) =>
      frame(theme, width, ['First row', 'Last row'], { variant: 'bracket' }),
    ),
  },
  {
    name: 'Frame',
    state: 'Long labels',
    unicode: true,
    build: still((width, { theme }) =>
      frame(
        theme,
        width,
        [
          'A deliberately long row that has to be cut before it reaches the border of the frame.',
          'Wide characters: 漢字かな交じり文 and an emoji 👩‍👩‍👧‍👦.',
        ],
        {
          title:
            'A title that is far too long for the top border of this frame',
          badge: '12 / 34',
        },
      ),
    ),
  },
  {
    name: 'Meter',
    state: 'Levels',
    build: still((width, { theme }) => meters(theme, width)),
  },
  {
    name: 'Status',
    state: 'All states',
    build: still((width, { theme }) =>
      (
        [
          'running',
          'done',
          'failed',
          'cancelled',
          'skipped',
          'incomplete',
        ] as const
      ).map((status) => fit(`${statusMark(theme, status)} ${status}`, width)),
    ),
  },
  {
    name: 'Status',
    state: 'Running at fixed times',
    build: still((width, { theme }) =>
      [0, 1000, 2000, 3000, 4000].map((at) =>
        fit(`${statusMark(theme, 'running', at)} ${at} ms`, width),
      ),
    ),
  },
  {
    name: 'Rule',
    state: 'One label',
    build: still((width, { theme }) => [
      ruleLine(theme, width, { left: 'Section' }),
    ]),
  },
  {
    name: 'Rule',
    state: 'Two labels',
    build: still((width, { theme }) => [
      ruleLine(theme, width, { left: 'Left label', right: 'Right label' }),
    ]),
  },
  {
    name: 'Gradient',
    state: 'Sweep',
    build: still((width, { theme }) => [
      fit(gradient(theme, 'A gradient sweep across one line'), width),
    ]),
  },
  {
    name: 'Interview',
    state: 'One row',
    build: (env) =>
      createInterview(
        { ...env, rows: () => 1, terminal: () => env.tui.terminal },
        [{ id: 'name', kind: 'text', prompt: 'Enter a name' }],
        () => env.done(),
      ),
  },
];
