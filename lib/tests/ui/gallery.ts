import type { Theme } from '@earendil-works/pi-coding-agent';
import type {
  Component,
  KeybindingsManager,
  TUI,
} from '@earendil-works/pi-tui';

import {
  activityFrame,
  createInterview,
  fit,
  frame,
  glyphs,
  gradient,
  meter,
  ruleLine,
  styles,
  usageTone,
} from '@devastion/lib/ui';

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
      frame(theme, width, ['A titled box.', 'With two rows.'], {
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
    name: 'Activity',
    state: 'Parallel jobs',
    build: still((width, { theme }) =>
      activityFrame(
        theme,
        width,
        [
          { name: 'scout', started: 1000, status: 'running' },
          { name: 'reviewer', started: 500, finished: 2500, status: 'error' },
          {
            name: 'verifier',
            started: 2000,
            finished: 3500,
            status: 'success',
          },
        ],
        4000,
      ),
    ),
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
