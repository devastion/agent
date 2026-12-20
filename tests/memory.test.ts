import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { OverlayHost, OverlayView } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionUIContext,
  TerminalInputHandler,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import memory from '../extensions/memory.ts';
import { runChild } from '../extensions/subagents/child.ts';
import {
  createTui,
  keys,
  plain,
  problems,
  theme,
} from '../lib/tests/ui/harness.ts';

vi.mock(import('../extensions/subagents/child.ts'), { spy: true });

const draft = vi.mocked(runChild);
const original = 'remember the exact label';
const proposed = 'Use the label “Pending”.';
const enter = '\r';
const down = '\u001b[B';
const pageDown = '\u001b[6~';
const escape = '\u001b';
const model: NonNullable<ExtensionCommandContext['model']> = {
  id: 'current',
  name: 'Current model',
  provider: 'example',
  api: 'openai-completions',
  baseUrl: 'https://example.test',
  reasoning: true,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100,
  maxTokens: 50,
};
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'agent-memory-'));
  draft.mockReset();
  draft.mockResolvedValue(proposed);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function harness({
  mode = 'tui',
  hasModel = true,
  path = join(directory, 'private', 'memory.db'),
}: {
  mode?: ExtensionCommandContext['mode'];
  hasModel?: boolean;
  path?: string;
} = {}) {
  type Command = Parameters<ExtensionAPI['registerCommand']>[1];
  let command: Command | undefined;
  let view: OverlayView | undefined;
  let terminalInput: TerminalInputHandler | undefined;
  const releaseInput = vi.fn(() => {
    terminalInput = undefined;
  });
  const tui = createTui(20);
  const custom: OverlayHost['ui']['custom'] = (factory) =>
    new Promise((resolve, reject) => {
      void Promise.resolve(
        factory(tui, theme, keys, (value) => {
          const current = view;
          view = undefined;
          resolve(value);
          current?.dispose?.();
        }),
      ).then((component) => {
        view = component;
      }, reject);
    });
  const select = vi.fn<ExtensionUIContext['select']>();
  const editor = vi.fn<ExtensionUIContext['editor']>();
  const notify = vi.fn<ExtensionUIContext['notify']>();
  const setStatus = vi.fn<ExtensionUIContext['setStatus']>();
  const api: Pick<ExtensionAPI, 'on' | 'registerCommand'> = {
    on: vi.fn(),
    registerCommand(name: string, value: Command) {
      expect(name).toBe('memory');
      command = value;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only command and shutdown registration are used.
  memory(api as ExtensionAPI, path);
  if (!command) {
    throw new Error('Memory command was not registered.');
  }
  const handler = command.handler;
  const ui: Pick<
    ExtensionUIContext,
    'select' | 'editor' | 'notify' | 'setStatus' | 'onTerminalInput'
  > &
    Pick<OverlayHost['ui'], 'custom'> = {
    custom,
    select,
    editor,
    notify,
    setStatus,
    onTerminalInput(listener) {
      terminalInput = listener;
      return releaseInput;
    },
  };
  const context: Partial<ExtensionCommandContext> = {
    mode,
    hasUI: mode === 'tui',
    model: hasModel ? model : undefined,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply only the UI methods used by the command.
    ui: ui as ExtensionUIContext,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply only the context fields used by the command.
  const commandContext = context as ExtensionCommandContext;

  function screen() {
    const lines = view?.render(54) ?? [];
    expect(problems(lines, 54)).toEqual([]);
    expect(lines.length).toBeLessThanOrEqual(17);
    return plain(lines).join('\n');
  }

  return {
    path,
    select,
    editor,
    notify,
    setStatus,
    releaseInput,
    screen,
    input: (data: string) => terminalInput?.(data),
    run: (args = original) => handler(args, commandContext),
    async ready() {
      await vi.waitFor(() => expect(view).toBeDefined());
      screen();
    },
    press(...inputs: Array<string>) {
      for (const data of inputs) {
        if (!view?.handleInput) {
          throw new Error('The review dialog is not active.');
        }
        view.handleInput(data);
        screen();
      }
    },
    rows() {
      using database = new DatabaseSync(path, { readOnly: true });
      return database
        .prepare('SELECT id, text, created_at FROM memories ORDER BY id')
        .all();
    },
  };
}

test('reviews a scrollable draft and original before saving with the current model', async () => {
  const app = harness();
  const text = `${proposed}\n${Array.from({ length: 20 }, (_, line) => `Line ${line + 1}`).join('\n')}`;
  draft.mockResolvedValue(text);
  const result = app.run();
  await app.ready();
  expect(draft).toHaveBeenCalledWith(
    expect.objectContaining({ model: undefined, tools: [] }),
    JSON.stringify(original),
    model,
    expect.anything(),
    expect.any(String),
    false,
    true,
    expect.any(AbortSignal),
    expect.any(Function),
    undefined,
    undefined,
  );
  expect(app.screen()).toContain(proposed);
  expect(app.screen()).toContain('> Reject');
  expect(app.screen()).not.toContain('Line 20');
  app.press(pageDown, pageDown);
  expect(app.screen()).toContain('Line 20');
  app.press(down, down, enter);
  expect(app.screen()).toContain('Original input');
  expect(app.screen()).toContain(original);
  expect(app.screen()).not.toContain('Save memory');
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
  app.press(enter, down, enter);
  await result;
  expect(app.rows()).toEqual([{ id: 1, text, created_at: expect.any(Number) }]);
  expect((await stat(app.path)).mode & 0o777).toBe(0o600);
  expect((await stat(dirname(app.path))).mode & 0o777).toBe(0o700);
  expect(app.notify).toHaveBeenCalledWith('Memory saved.', 'info');

  const second = app.run();
  await app.ready();
  app.press(down, enter);
  await second;
  expect(app.rows().map(({ id }) => id)).toEqual([1, 2]);
});

test('rephrases in a prefilled editor and reviews the exact edit', async () => {
  const app = harness();
  const edited = "Use 'Pending'.\n  Keep the second line.";
  app.select.mockResolvedValue('Rephrase');
  app.editor.mockResolvedValueOnce('  ').mockResolvedValueOnce(edited);
  const result = app.run();
  await app.ready();
  app.press(enter);
  await app.ready();
  expect(app.editor.mock.calls).toEqual([
    ['Rephrase memory', proposed],
    ['Rephrase memory (enter some text)', '  '],
  ]);
  expect(app.screen()).toContain('Keep the second line.');
  expect(draft).toHaveBeenCalledTimes(1);
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
  app.press(down, enter);
  await result;
  expect(app.rows()[0]?.['text']).toBe(edited);
});

test('reruns the original input and still requires approval', async () => {
  const app = harness();
  app.select.mockResolvedValue('Run original input again');
  draft
    .mockResolvedValueOnce(proposed)
    .mockResolvedValueOnce('Second proposal');
  const result = app.run();
  await app.ready();
  app.press(enter);
  await app.ready();
  expect(app.screen()).toContain('Second proposal');
  expect(draft.mock.calls.map(([, input]) => input)).toEqual([
    JSON.stringify(original),
    JSON.stringify(original),
  ]);
  app.press(escape);
  await result;
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('cancels the child with Escape and refuses overlapping commands', async () => {
  const app = harness();
  draft.mockImplementation(
    (...[, , , , , , , signal]) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const result = app.run();
  await app.run();
  expect(app.notify).toHaveBeenCalledWith(
    'A memory is already in progress.',
    'warning',
  );
  expect(app.input(escape)).toEqual({ consume: true });
  await result;
  expect(app.releaseInput).toHaveBeenCalledOnce();
  expect(app.setStatus).toHaveBeenLastCalledWith('memory', undefined);
  expect(app.notify).toHaveBeenLastCalledWith('Memory cancelled.', 'info');
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('cancels from the rejection menu without touching the database', async () => {
  const app = harness();
  app.select.mockResolvedValue('Cancel');
  const result = app.run();
  await app.ready();
  app.press(enter);
  await result;
  expect(app.select.mock.calls[0]?.[1]).toEqual([
    'Rephrase',
    'Run original input again',
    'Cancel',
  ]);
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('requires input, a terminal, and a current model', async () => {
  const headless = harness({ mode: 'print' });
  const noModel = harness({ hasModel: false });
  await noModel.run('  ');
  await headless.run();
  await noModel.run();
  expect(noModel.notify).toHaveBeenCalledWith(
    'Usage: /memory <what-to-remember>',
    'warning',
  );
  expect(headless.notify).toHaveBeenCalledWith(
    '/memory requires an interactive terminal.',
    'warning',
  );
  expect(noModel.notify).toHaveBeenCalledWith(
    expect.stringContaining('Select a model'),
    'error',
  );
  expect(draft).not.toHaveBeenCalled();
});

test.each(['empty', 'failed'])(
  'reports an %s draft without opening review',
  async (failure) => {
    const app = harness();
    if (failure === 'empty') {
      draft.mockResolvedValue(' ');
    } else {
      draft.mockRejectedValue(new Error('Model unavailable.'));
    }
    await app.run();
    expect(app.screen()).toBe('');
    expect(app.notify).toHaveBeenLastCalledWith(
      expect.stringContaining(
        failure === 'empty' ? 'empty memory' : 'Model unavailable.',
      ),
      'error',
    );
    await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
  },
);

test('reports database write errors without claiming to save', async () => {
  const app = harness({ path: directory });
  const result = app.run();
  await app.ready();
  app.press(down, enter);
  await result;
  expect(app.notify).toHaveBeenLastCalledWith(
    expect.stringContaining('Memory could not be saved.'),
    'error',
  );
  expect(app.notify).not.toHaveBeenCalledWith('Memory saved.', 'info');
});
