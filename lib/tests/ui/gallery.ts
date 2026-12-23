import type { Theme } from '@earendil-works/pi-coding-agent';
import type {
  Component,
  KeybindingsManager,
  TUI,
} from '@earendil-works/pi-tui';

import {
  confirmAction,
  confirmCommandPreview,
  activityFrame,
  createInterview,
  fit,
  frame,
  glyphs,
  gradient,
  meter,
  openJobPanel,
  openPatchPanel,
  renderAnswers,
  renderTaskList,
  ruleLine,
  styles,
  usageTone,
} from '@devastion/lib/ui';
import type { JobRow, OverlayHost, PatchRow } from '@devastion/lib/ui';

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

/** Builds the view of a dialog that opens as an overlay. */
function dialog(open: (host: OverlayHost) => Promise<boolean | object | void>) {
  return ({ tui, theme, keys, done }: SampleEnv): Component => {
    let view: Component | Promise<Component> | undefined;
    const host: OverlayHost = {
      mode: 'tui',
      ui: {
        custom: (factory) =>
          new Promise((resolve) => {
            view = factory(tui, theme, keys, resolve);
          }),
        notify() {},
      },
    };
    void open(host).then(done);
    if (!view || !('render' in view)) {
      throw new Error('The dialog did not open.');
    }
    return view;
  };
}

const jobs: ReadonlyArray<JobRow> = [
  { id: 1, command: 'vp run build', state: 'exited', detail: 'exit 0, 12 s' },
  { id: 2, command: 'vp test run', state: 'failed', detail: 'exit 1, 48 s' },
  { id: 3, command: 'sleep 600', state: 'stopped', detail: 'stopped 3 s' },
  {
    id: 4,
    command:
      'vp dev --host 127.0.0.1 --port 5173 --open /a/long/path/to/a/page',
    state: 'running',
    detail: 'running 2 min 5 s',
  },
];

function jobPanel(rows: ReadonlyArray<JobRow>, output: string) {
  return dialog((host) =>
    openJobPanel(host, {
      rows: () => rows,
      output: () => output,
      stop() {},
      onChange: () => () => undefined,
    }),
  );
}

const patches: ReadonlyArray<PatchRow> = [
  {
    id: 1,
    label: 'implementer: Add a retry to the upload',
    state: 'applied',
    detail: 'applied to 2 files',
  },
  {
    id: 2,
    label: 'documentarian: Describe the retry options in the README',
    state: 'ready',
    detail: '1 file to review',
  },
  {
    id: 3,
    label: 'tester: Cover the upload',
    state: 'conflict',
    detail: 'conflicts',
  },
  {
    id: 4,
    label: 'simplifier: Remove the old upload path and its options',
    state: 'working',
    detail: 'working, edit',
  },
];

const patchText = `Described both options.
- Not checked: the rendered page.

diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1,3 +1,4 @@
 # Upload
-- Fails at once.
+- \`retries\`: how often to try again.
+- \`delay\`: how long to wait.
${Array.from({ length: 20 }, (_, i) => ` Line ${i + 1}`).join('\n')}`;

function patchPanel(rows: ReadonlyArray<PatchRow>, selected?: number) {
  return dialog((host) =>
    openPatchPanel(
      host,
      {
        rows: () => rows,
        text: (id) => (id === 4 ? '' : patchText),
        stop() {},
        onChange: () => () => undefined,
      },
      selected,
    ),
  );
}

const tasks = [
  { title: 'Read the parser', state: 'completed' },
  { title: 'Try the old tokenizer', state: 'cancelled' },
  {
    title:
      'Fix the off-by-one in the token window and add a regression test for long input',
    state: 'running',
  },
  { title: 'Update docs', state: 'pending' },
  { title: 'Rename the option', state: 'parked' },
] as const;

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
  {
    name: 'Command preview',
    state: 'Approve',
    build: dialog((host) =>
      confirmCommandPreview(
        host,
        'Destructive operation',
        'rm -rf build dist && git clean -fdx',
      ),
    ),
  },
  {
    name: 'Confirm action',
    state: 'Short',
    build: dialog((host) =>
      confirmAction(host, {
        title: 'Enable YOLO?',
        body: 'Destructive commands and file overwrites will be approved automatically, including in subagents.',
        action: 'Enable YOLO',
      }),
    ),
  },
  {
    name: 'Confirm action',
    state: 'Long body',
    build: dialog((host) =>
      confirmAction(host, {
        title: 'Forget project memory?',
        body: Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n'),
        action: 'Forget memory',
      }),
    ),
  },
  { name: 'Jobs', state: 'Empty', build: jobPanel([], '') },
  {
    name: 'Jobs',
    state: 'Running',
    build: jobPanel(
      jobs,
      Array.from({ length: 30 }, (_, i) => `[${i}] GET /page/${i} 200`).join(
        '\n',
      ),
    ),
  },
  { name: 'Jobs', state: 'No output', build: jobPanel(jobs, '') },
  { name: 'Patches', state: 'Empty', build: patchPanel([]) },
  { name: 'Patches', state: 'Ready', build: patchPanel(patches, 2) },
  { name: 'Patches', state: 'Conflict', build: patchPanel(patches, 3) },
  { name: 'Patches', state: 'Working', build: patchPanel(patches, 4) },
  {
    name: 'Task list',
    state: 'Every state',
    build: still((width, { theme }) => renderTaskList(theme, tasks, width)),
  },
  {
    name: 'Task list',
    state: 'Collapsed',
    build: still((width, { theme }) =>
      renderTaskList(
        theme,
        Array.from({ length: 14 }, (_, i) => ({
          title: `Step ${i + 1}`,
          state: i < 6 ? 'completed' : 'pending',
        })),
        width,
      ),
    ),
  },
  {
    name: 'Answers',
    state: 'Submitted',
    build: still((width, { theme }) =>
      renderAnswers(
        theme,
        [
          {
            id: 'storage',
            kind: 'single',
            prompt:
              'Which storage should the cache use?\n\nSQLite is one file.',
            options: [{ id: 'sqlite', label: 'SQLite' }],
          },
          {
            id: 'platforms',
            kind: 'multiple',
            prompt: 'Which platforms?',
            options: [{ id: 'macos', label: 'macOS' }],
          },
          { id: 'name', kind: 'text', prompt: 'Name the release' },
        ],
        {
          status: 'submitted',
          answers: [
            {
              questionId: 'storage',
              kind: 'answered',
              values: [{ kind: 'option', optionId: 'sqlite' }],
            },
            {
              questionId: 'platforms',
              kind: 'answered',
              values: [
                { kind: 'option', optionId: 'macos' },
                { kind: 'custom', text: 'FreeBSD' },
              ],
            },
            { questionId: 'name', kind: 'skipped' },
          ],
        },
        width,
      ),
    ),
  },
  {
    name: 'Answers',
    state: 'Cancelled',
    build: still((width, { theme }) =>
      renderAnswers(theme, [], { status: 'cancelled' }, width),
    ),
  },
];
