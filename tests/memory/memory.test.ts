import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isRecord } from '@devastion/lib';
import { saveMemory, workspaceRoot } from '../../extensions/memory/store.ts';
import type { OverlayHost, OverlayView } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionUIContext,
  TerminalInputHandler,
} from '@earendil-works/pi-coding-agent';
import { createEventBus } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

import memory from '../../extensions/memory/index.ts';
import { runChild } from '../../extensions/subagents/child.ts';
import {
  createTui,
  keys,
  plain,
  problems,
  theme,
} from '../../lib/tests/ui/harness.ts';

vi.mock(import('../../extensions/subagents/child.ts'), { spy: true });

const response = (text: string) => ({
  text,
  outcome: 'success' as const,
  usage: [],
  durationMs: 1,
});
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
  vi.stubEnv('PI_CODING_AGENT_DIR', join(directory, 'profile'));
  draft.mockReset();
  draft.mockResolvedValue(response(proposed));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function harness({
  mode = 'tui',
  hasModel = true,
  trustEvent = true,
  trusted = true,
  autoRecall = true,
  maxRecallTokens = 1500,
  path = join(directory, 'private', 'memory.db'),
}: {
  mode?: ExtensionCommandContext['mode'];
  hasModel?: boolean;
  path?: string;
  trustEvent?: boolean;
  trusted?: boolean;
  autoRecall?: boolean;
  maxRecallTokens?: number;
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
  const on = vi.fn();
  const appendEntry = vi.fn();
  const stored: Array<{ customType: string; content: string }> = [];
  const confirm = vi.fn<ExtensionUIContext['confirm']>();
  const input = vi.fn<ExtensionUIContext['input']>();
  const api: Pick<
    ExtensionAPI,
    'on' | 'registerCommand' | 'appendEntry' | 'events'
  > = {
    on,
    events: createEventBus(),
    appendEntry,
    registerCommand(name: string, value: Command) {
      expect(name).toBe('memory');
      command = value;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only command and shutdown registration are used.
  memory(api as ExtensionAPI, path, undefined, { autoRecall, maxRecallTokens });
  if (!command) {
    throw new Error('Memory command was not registered.');
  }
  const handler = command.handler;
  const ui: Pick<
    ExtensionUIContext,
    | 'select'
    | 'input'
    | 'confirm'
    | 'editor'
    | 'notify'
    | 'setStatus'
    | 'onTerminalInput'
  > &
    Pick<OverlayHost['ui'], 'custom'> = {
    custom,
    input,
    confirm,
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
    cwd: directory,
    isProjectTrusted: () => trusted,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Mock session entries for the active branch.
    sessionManager: {
      getBranch: () =>
        appendEntry.mock.calls.map(([customType, data]) => ({
          type: 'custom',
          customType,
          data,
        })),
      buildContextEntries: () =>
        stored.map((message) => ({ type: 'custom_message', ...message })),
    } as ExtensionCommandContext['sessionManager'],
    hasUI: mode === 'tui',
    model: hasModel ? model : undefined,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply only the UI methods used by the command.
    ui: ui as ExtensionUIContext,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply only the context fields used by the command.
  const commandContext = context as ExtensionCommandContext;

  function emit(name: string, event: object): string {
    const callback: unknown = on.mock.calls.find(([key]) => key === name)?.[1];
    if (typeof callback !== 'function') {
      throw new Error('Missing handler ' + name);
    }
    // oxlint-disable-next-line quality/no-reflect-apply -- Exercise the mock's captured callback.
    const value: unknown = Reflect.apply(callback, undefined, [event, context]);
    const message = isRecord(value) ? value['message'] : undefined;
    if (
      !isRecord(message) ||
      typeof message['customType'] !== 'string' ||
      typeof message['content'] !== 'string'
    ) {
      return '';
    }
    // Pi stores the returned message in the session.
    stored.push({
      customType: message['customType'],
      content: message['content'],
    });
    return message['content'];
  }
  if (trustEvent) {
    emit('project_trust', {});
  }
  emit('session_start', {});

  function screen() {
    const lines = view?.render(54) ?? [];
    expect(problems(lines, 54)).toEqual([]);
    expect(lines.length).toBeLessThanOrEqual(17);
    return plain(lines).join('\n');
  }

  return {
    path,
    confirm,
    filename: input,
    appendEntry,
    recall: (prompt: string) =>
      emit('before_agent_start', { messageType: 'user', prompt }),
    compact: () => stored.splice(0),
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
  draft.mockResolvedValue(response(text));
  const result = app.run();
  await app.ready();
  expect(draft).toHaveBeenCalledWith(
    expect.objectContaining({
      role: expect.objectContaining({ model: undefined, tools: [] }),
      task: JSON.stringify(original),
      kind: 'memory',
      signal: expect.any(AbortSignal),
      context: expect.objectContaining({ model }),
    }),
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
    .mockResolvedValueOnce(response(proposed))
    .mockResolvedValueOnce(response('Second proposal'));
  const result = app.run();
  await app.ready();
  app.press(enter);
  await app.ready();
  expect(app.screen()).toContain('Second proposal');
  expect(draft.mock.calls.map(([{ task }]) => task)).toEqual([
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
    ({ signal }) =>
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
      draft.mockResolvedValue(response(' '));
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

test('recalls at most five matching trusted project memories within budget', async () => {
  const app = harness();
  for (let i = 0; i < 7; i++) {
    await saveMemory(
      app.path,
      `project preference ${i}`,
      workspaceRoot(directory),
    );
  }
  await saveMemory(app.path, 'global preference');
  await saveMemory(app.path, 'other preference', '/other');
  expect(app.recall('preference').match(/project preference/gu)).toHaveLength(
    5,
  );
  const rest = app.recall('preference');
  expect(rest.match(/project preference [01]/gu)).toHaveLength(2);
  expect(rest).not.toMatch(/global preference|other preference/u);
  expect(app.recall('unrelated')).toBe('');
  expect(harness({ trusted: false }).recall('preference')).toBe('');
  expect(harness({ autoRecall: false }).recall('preference')).toBe('');
  expect(harness({ maxRecallTokens: 5 }).recall('preference')).toBe('');
  app.select
    .mockImplementationOnce(async (_title, items) => items[0])
    .mockResolvedValueOnce('Dismiss');
  await app.run('recall');
  app.compact();
  const next = app.recall('preference');
  expect(next).toContain('preference 5');
  expect(next).not.toContain('preference 6');
});

test('stores each memory once and recalls it again after compaction', async () => {
  const app = harness();
  await saveMemory(
    app.path,
    'Use tabs for indentation',
    workspaceRoot(directory),
  );
  expect(app.recall('Fix the indentation here')).toContain('Use tabs');
  expect(app.recall('Check the indentation again')).toBe('');
  app.compact();
  expect(app.recall('Check the indentation again')).toContain('Use tabs');
});

test('ignores memories that share only common or short words', async () => {
  const app = harness();
  await saveMemory(
    app.path,
    'Each release branch needs a changelog file',
    workspaceRoot(directory),
  );
  expect(app.recall('Rename the config file please')).toBe('');
  expect(app.recall('Which branch is this?')).toBe('');
  expect(app.recall('Create a branch for the release')).toContain('changelog');
});

test('manually selects, edits, exports and forgets global memories with approval', async () => {
  const app = harness();
  await saveMemory(app.path, 'global preference');
  app.select.mockImplementation(async (_title, items) => items[0]);
  app.select
    .mockImplementationOnce(async (_title, items) => items[0])
    .mockResolvedValueOnce('Include in this branch');
  await app.run('search preference');
  expect(app.recall('other')).toContain('global preference');
  expect(app.recall('other')).toBe('');
  app.confirm.mockResolvedValue(false);
  await app.run('forget');
  expect(app.rows()).toHaveLength(1);
  app.confirm.mockResolvedValue(true);
  app.editor.mockResolvedValue('new preference');
  await app.run('edit');
  expect(app.recall('other')).toContain('new preference');
  app.filename.mockResolvedValue('export.json');
  await app.run('export');
  expect((await stat(join(directory, 'export.json'))).mode & 0o777).toBe(0o600);
  await app.run('forget');
  expect(app.rows()).toHaveLength(0);
});

test('keeps session memory on the branch without a database', async () => {
  const app = harness();
  const result = app.run('--session remember');
  await app.ready();
  app.press(down, enter);
  await result;
  expect(app.appendEntry).toHaveBeenCalledOnce();
  expect(app.recall('hello')).toContain(proposed);
  await app.run('search pending label');
  expect(app.select).toHaveBeenCalledWith(
    'Choose a memory',
    [expect.stringContaining(proposed)],
    expect.anything(),
  );
  app.select.mockClear();
  await app.run('search pend');
  await app.run('search !!!');
  expect(app.select).not.toHaveBeenCalled();
  await expect(stat(app.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('rejects truncated memory drafts', async () => {
  const app = harness();
  draft.mockResolvedValueOnce({ ...response('partial'), outcome: 'truncated' });
  await app.run();
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('truncated'),
    'error',
  );
});

test('masks sensitive assignments before drafting, reviewing and saving a revision', async () => {
  const app = harness();
  app.select.mockResolvedValue('Rephrase');
  app.editor.mockResolvedValue('password=private-edited');
  draft.mockResolvedValue(response('password=private-model'));
  const result = app.run('--global password=private-input');
  await app.ready();
  expect(draft.mock.calls[0]?.[0].task).not.toContain('private-input');
  expect(app.screen()).not.toContain('private-model');
  app.press(enter);
  await app.ready();
  expect(app.screen()).not.toContain('private-edited');
  app.press(down, enter);
  await result;
  expect(app.rows()[0]?.['text']).toContain('[REDACTED:');
  expect(app.recall('password')).toBe('');
});

test('failed database reads do not prevent normal prompts', async () => {
  const app = harness({ path: directory });
  expect(app.recall('query')).toBe('');
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('Memory recall unavailable'),
    'warning',
  );
});

test('requires explicit project approval even when Pi assumes trust', async () => {
  const app = harness({ trustEvent: false });
  await saveMemory(app.path, 'trusted preference', workspaceRoot(directory));
  expect(app.recall('preference')).toBe('');
});
