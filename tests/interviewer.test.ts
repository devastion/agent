import type { OverlayHost } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Check } from 'typebox/value';
import { expect, test, vi } from 'vite-plus/test';
import interviewer from '../extensions/interviewer.ts';
import {
  createOverlay,
  plain,
  problems,
  theme,
} from '../lib/tests/ui/harness.ts';

const up = '\u001b[A';
const down = '\u001b[B';
const pageUp = '\u001b[5~';
const pageDown = '\u001b[6~';
const enter = '\r';
const back = '\u001b[Z';
const skip = '\u001bs';
const escape = '\u001b';

function harness({
  mode = 'tui',
  hasUI = mode !== 'print',
  rows = 24,
  width = 64,
  signal: sessionSignal,
}: {
  mode?: ExtensionToolContext['mode'];
  hasUI?: boolean;
  rows?: number;
  width?: number;
  signal?: AbortSignal;
} = {}) {
  let tool: ToolDefinition | undefined;
  let start: (() => void) | undefined;
  let shutdown: (() => void) | undefined;
  const overlay = createOverlay(rows);
  const open = vi.fn();
  const custom: OverlayHost['ui']['custom'] = (factory, options) => {
    open(options);
    expect(overlay.view).toBeUndefined();
    return overlay.custom(factory, options);
  };
  const api = {
    registerTool(definition: ToolDefinition) {
      expect(tool).toBeUndefined();
      tool = definition;
    },
    on(name: string, handler: (event: object, context: object) => void) {
      if (name === 'session_start') {
        start = () => handler({}, { mode, hasUI });
      }
      if (name === 'session_shutdown') {
        shutdown = () => handler({}, {});
      }
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only the registration hooks used by the interviewer are needed.
  interviewer(api as ExtensionAPI);
  expect(tool).toBeUndefined();
  start?.();
  if (!tool || !shutdown) {
    throw new Error(
      'The interviewer extension did not register a tool and shutdown handler.',
    );
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only the mode, signal, and overlay host are used.
  const context = {
    mode,
    hasUI,
    signal: sessionSignal,
    ui: { custom },
  } as ExtensionToolContext;
  const registered = tool;

  function screen() {
    const lines = overlay.view?.render(width) ?? [];
    expect(problems(lines, width)).toEqual([]);
    expect(lines.length).toBeLessThanOrEqual(Math.floor(rows * 0.85));
    return plain(lines).join('\n');
  }

  function burst(...presses: Array<string>) {
    for (const data of presses) {
      if (!overlay.view?.handleInput) {
        throw new Error('The interviewer dialog is not active.');
      }
      overlay.view.handleInput(data);
    }
  }

  return {
    tool: registered,
    shutdown,
    open,
    screen,
    call: (args: object, signal?: AbortSignal) =>
      registered.execute('test', args, signal, undefined, context),
    async ready() {
      await vi.waitFor(() => expect(overlay.view).toBeDefined());
      screen();
    },
    burst,
    press(...presses: Array<string>) {
      for (const data of presses) {
        burst(data);
        screen();
      }
    },
  };
}

const single = {
  id: '10',
  kind: 'single',
  prompt: 'Choose a color',
  allowCustom: true,
  options: [
    { id: 'blue', label: 'Blue' },
    { id: 'green', label: 'Green' },
  ],
  recommendedOptionId: 'green',
};
const multiple = {
  id: '2',
  kind: 'multiple',
  prompt: 'Choose toppings',
  allowCustom: true,
  options: [
    { id: 'olives', label: 'Olives' },
    { id: 'basil', label: 'Basil' },
  ],
  recommendedOptionId: 'olives',
};
const text = { id: 'name', kind: 'text', prompt: 'Enter a name' };
const optional = {
  id: 'note',
  kind: 'text',
  prompt: 'Add a note',
  optional: true,
};

test('registers exactly one sequential ask_user tool', () => {
  const { tool } = harness();
  expect(tool).toMatchObject({ name: 'ask_user', executionMode: 'sequential' });
  expect(Check(tool.parameters, { questions: [single, multiple, text] })).toBe(
    true,
  );
  expect(Check(tool.parameters, { questions: [] })).toBe(false);
});

test('draws the questions with their answers instead of JSON', () => {
  const { tool } = harness();
  const args = { questions: [single, multiple, text] };
  const draw = (details: unknown, content = 'raw text', isError = false) => {
    const options = { expanded: false, isPartial: false };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The renderers read only the arguments and flags.
    const context = { ...options, args, isError } as Parameters<
      NonNullable<typeof tool.renderCall>
    >[2];
    const result = {
      content: [{ type: 'text' as const, text: content }],
      details,
    };
    return plain([
      ...(tool.renderCall?.(args, theme, context).render(60) ?? []),
      ...(tool.renderResult?.(result, options, theme, context).render(60) ??
        []),
    ]).map((line) => line.trimEnd());
  };
  const lines = draw({
    status: 'submitted',
    answers: [
      {
        questionId: '10',
        kind: 'answered',
        values: [{ kind: 'option', optionId: 'green' }],
      },
      {
        questionId: '2',
        kind: 'answered',
        values: [
          { kind: 'option', optionId: 'basil' },
          { kind: 'custom', text: 'Pesto' },
        ],
      },
      { questionId: 'name', kind: 'skipped' },
    ],
  });
  expect(lines.map((line) => line.replace(/^ {2}\S /u, '- '))).toEqual([
    'Ask user 3 questions',
    'Choose a color',
    '- Green',
    'Choose toppings',
    '- Basil',
    '- Custom: Pesto',
    'Enter a name',
    '    Skipped',
  ]);
  expect(draw({ status: 'cancelled' })).toContain('Cancelled without answers');
  expect(draw(undefined, 'No terminal.', true)).toContain('No terminal.');
});

test('keeps pasted lines separate in free text and custom answers', async () => {
  const app = harness();
  const result = app.call({ questions: [text, single] });
  await app.ready();
  app.press('\u001b[200~alpha\r\nbeta\ngamma\rdelta\u001b[201~', enter);
  app.press(down, down, enter, '\u001b[200~first\nsecond\u001b[201~', enter);
  app.press(down, down, enter);
  await expect(result).resolves.toMatchObject({
    details: {
      status: 'submitted',
      answers: [
        {
          questionId: 'name',
          values: [{ kind: 'text', text: 'alpha beta gamma delta' }],
        },
        {
          questionId: '10',
          values: [{ kind: 'custom', text: 'first second' }],
        },
      ],
    },
  });
});

test('waits for choice and submit selections to render before accepting Enter', async () => {
  const app = harness();
  const result = app.call({ questions: [single] });
  await app.ready();
  app.burst(down, enter);
  expect(app.screen()).toContain('> ( ) Green');
  app.burst(enter, down, enter);
  expect(app.screen()).toContain('Review answers');
  app.burst(down, enter);
  expect(app.screen()).toContain('> Submit answers');
  app.press(enter);
  await expect(result).resolves.toMatchObject({
    details: {
      status: 'submitted',
      answers: [
        { questionId: '10', values: [{ kind: 'option', optionId: 'green' }] },
      ],
    },
  });
});

test('blocks answers and skips in a one-row dialog while keeping Escape available', async () => {
  const app = harness({ rows: 3 });
  const result = app.call({ questions: [optional] });
  await app.ready();
  expect(app.screen()).toBe('Resize to answer');
  app.burst('A hidden answer', enter, skip);
  expect(app.screen()).toBe('Resize to answer');
  app.press(escape);
  await expect(result).resolves.toMatchObject({
    details: { status: 'cancelled' },
  });
});

test('collects a mixed batch, preserves choices on Back, and edits from review', async () => {
  const app = harness();
  const result = app.call({ questions: [single, multiple, text, optional] });
  await app.ready();
  expect(app.screen()).toContain('Question 1/4');
  expect(app.screen()).toContain('( ) Green (recommended)');
  app.press(down, enter);
  expect(app.screen()).toContain('[ ] Olives (recommended)');
  app.press(back);
  expect(app.screen()).toContain('(*) Green (recommended)');
  app.press(
    down,
    enter,
    down,
    ' ',
    up,
    enter,
    down,
    down,
    enter,
    '  Pesto  ',
    enter,
  );
  expect(app.screen()).toContain('[x] Basil');
  expect(app.screen()).toContain('[x] Olives (recommended)');
  expect(app.screen()).toContain('Custom: Pesto');
  app.press(down, enter, '  ', enter);
  expect(app.screen()).toContain('Enter an answer.');
  app.press('Mira', back);
  expect(app.screen()).toContain('[x] Basil');
  app.press(down, down, down, enter);
  expect(app.screen()).toContain('Mira');
  app.press(enter, skip);
  expect(app.screen()).toContain('Review answers');
  expect(app.screen()).toContain('Skipped');
  app.press(enter, down, down, enter, 'Purple', enter);
  expect(app.screen()).toContain('Custom: Purple');
  app.press(down, down, down, down, enter);
  const details = {
    status: 'submitted',
    answers: [
      {
        questionId: '10',
        kind: 'answered',
        values: [{ kind: 'custom', text: 'Purple' }],
      },
      {
        questionId: '2',
        kind: 'answered',
        values: [
          { kind: 'option', optionId: 'olives' },
          { kind: 'option', optionId: 'basil' },
          { kind: 'custom', text: 'Pesto' },
        ],
      },
      {
        questionId: 'name',
        kind: 'answered',
        values: [{ kind: 'text', text: 'Mira' }],
      },
      { questionId: 'note', kind: 'skipped' },
    ],
  };
  await expect(result).resolves.toEqual({
    content: [{ type: 'text', text: JSON.stringify(details) }],
    details,
  });
  expect(app.screen()).toBe('');
});

test('requires a multiple choice answer and supports skipping a choice explicitly', async () => {
  const app = harness();
  const result = app.call({ questions: [{ ...multiple, optional: true }] });
  await app.ready();
  app.screen();
  app.press(down, down, down, enter);
  expect(app.screen()).toContain('Choose at least one answer.');
  app.press(skip);
  expect(app.screen()).toContain('Skipped');
  app.press(down, enter);
  await expect(result).resolves.toMatchObject({
    details: {
      status: 'submitted',
      answers: [{ questionId: '2', kind: 'skipped' }],
    },
  });
});

test('can remove a multiple choice custom answer and submit only a listed answer', async () => {
  const app = harness();
  const result = app.call({ questions: [multiple] });
  await app.ready();
  app.screen();
  app.press(
    enter,
    down,
    down,
    enter,
    'Custom',
    enter,
    enter,
    '\u0015',
    enter,
    down,
    enter,
    down,
    enter,
  );
  await expect(result).resolves.toMatchObject({
    details: {
      status: 'submitted',
      answers: [
        {
          questionId: '2',
          kind: 'answered',
          values: [{ kind: 'option', optionId: 'olives' }],
        },
      ],
    },
  });
});

test('scrolls a long prompt, long options, and the review in a narrow terminal', async () => {
  const app = harness({ rows: 11, width: 23 });
  const options = Array.from({ length: 10 }, (_, index) => ({
    id: `${index}`,
    label: `Choice ${index + 1} ${'Long漢字'.repeat(10)} end ${index + 1}`,
  }));
  const result = app.call({
    questions: [
      {
        ...single,
        recommendedOptionId: '9',
        prompt: `First part\n${'Long prompt 世界. '.repeat(7)}\nLast part`,
        options,
      },
    ],
  });
  await app.ready();
  expect(app.screen()).toContain('First part');
  const prompt = new Set<string>();
  for (let index = 0; index < 20; index += 1) {
    app.press(pageDown);
    prompt.add(app.screen());
  }
  expect([...prompt].some((screen) => screen.includes('Last part'))).toBe(true);
  app.press(pageUp, ...Array<string>(9).fill(down));
  expect(app.screen()).toContain('( ) Choice 10');
  const option = new Set<string>();
  for (let index = 0; index < 15; index += 1) {
    app.press(pageDown);
    option.add(app.screen());
  }
  expect([...option].some((screen) => screen.includes('(recommended)'))).toBe(
    true,
  );
  app.press(up, down, enter, down);
  expect(app.screen()).toContain('Submit answers');
  app.press(enter);
  await expect(result).resolves.toMatchObject({
    details: {
      status: 'submitted',
      answers: [
        {
          questionId: '10',
          kind: 'answered',
          values: [{ kind: 'option', optionId: '9' }],
        },
      ],
    },
  });
});

test.each([
  { questions: [] },
  { questions: [text, { ...text, prompt: 'Same ID' }] },
  { questions: [{ ...text, id: ' ' }] },
  { questions: [single, { ...text, prompt: ' \t\n' }] },
  { questions: [{ ...single, options: [] }] },
  { questions: [{ ...single, options: [{ id: 'green', label: '  ' }] }] },
  {
    questions: [
      {
        ...single,
        options: [
          { id: 'green', label: 'Green' },
          { id: 'green', label: 'Gray' },
        ],
      },
    ],
  },
  { questions: [{ ...single, recommendedOptionId: 'unknown' }] },
])('rejects invalid batches before opening an overlay (%j)', async (args) => {
  const app = harness();
  await expect(app.call(args)).rejects.toThrow();
  expect(app.open).not.toHaveBeenCalled();
});

test.each(['rpc', 'print', 'json', 'tui'] as const)(
  'does not offer ask_user without a terminal dialog in %s mode',
  (mode) => {
    expect(() => harness({ mode, hasUI: mode === 'rpc' })).toThrow(
      'did not register a tool',
    );
  },
);

test('Escape discards the entire batch from the review screen', async () => {
  const app = harness();
  const result = app.call({ questions: [text] });
  await app.ready();
  app.press('Mira', enter, escape);
  await expect(result).resolves.toMatchObject({
    details: { status: 'cancelled' },
  });
  expect(app.screen()).toBe('');
});

test('cancelling a queued call settles it without releasing the active dialog', async () => {
  const app = harness();
  const first = app.call({ questions: [text] });
  await app.ready();
  const controller = new AbortController();
  const queued = app.call({ questions: [optional] }, controller.signal);
  controller.abort();
  const last = app.call({ questions: [optional] });
  await expect(queued).resolves.toMatchObject({
    details: { status: 'cancelled' },
  });
  expect(app.open).toHaveBeenCalledTimes(1);
  app.press(escape);
  await first;
  await app.ready();
  expect(app.open).toHaveBeenCalledTimes(2);
  app.press(escape);
  await last;
});

test('an aborted call closes the dialog and lets the queued call open', async () => {
  const app = harness();
  const controller = new AbortController();
  const first = app.call({ questions: [text] }, controller.signal);
  await app.ready();
  const next = app.call({ questions: [optional] });
  expect(app.open).toHaveBeenCalledTimes(1);
  controller.abort();
  await expect(first).resolves.toMatchObject({
    details: { status: 'cancelled' },
  });
  await app.ready();
  expect(app.open).toHaveBeenCalledTimes(2);
  expect(app.screen()).toContain('Add a note');
  app.press(escape);
  await expect(next).resolves.toMatchObject({
    details: { status: 'cancelled' },
  });
});

test.each(['shutdown', 'session abort'] as const)(
  '%s cancels active and queued calls',
  async (stop) => {
    const controller = new AbortController();
    const app = harness({ signal: controller.signal });
    const first = app.call({ questions: [text] });
    const next = app.call({ questions: [optional] });
    await app.ready();
    if (stop === 'shutdown') {
      app.shutdown();
    } else {
      controller.abort();
    }
    await expect(Promise.all([first, next])).resolves.toEqual([
      {
        content: [{ type: 'text', text: '{"status":"cancelled"}' }],
        details: { status: 'cancelled' },
      },
      {
        content: [{ type: 'text', text: '{"status":"cancelled"}' }],
        details: { status: 'cancelled' },
      },
    ]);
    expect(app.open).toHaveBeenCalledTimes(1);
    expect(app.screen()).toBe('');
  },
);
