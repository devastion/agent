import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OverlayHost, OverlayView } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  TerminalInputHandler,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import changes from '../extensions/changes.ts';
import { captureFile } from '@devastion/lib';
import checkpoints, { restorePreview } from '../extensions/checkpoints.ts';
import { runReview } from '../extensions/subagents/index.ts';
import {
  createTui,
  keys,
  theme,
  plain,
  problems,
} from '../lib/tests/ui/harness.ts';

let root: string;
vi.mock('@earendil-works/pi-coding-agent', async (original) => ({
  ...(await original<object>()),
  getAgentDir: () => join(root, 'profile'),
}));
vi.mock('../extensions/subagents/index.ts', () => ({ runReview: vi.fn() }));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'change-commands-'));
  vi.mocked(runReview)
    .mockReset()
    .mockResolvedValue('High · example.ts:1 · missing guard');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const enter = '\r',
  tab = '\t',
  escape = '\u001b';

async function harness(trusted = true) {
  const cwd = join(root, 'project');
  await mkdir(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  const file = join(cwd, 'example.ts');
  await writeFile(file, 'first line\n');
  await writeFile(join(cwd, 'other.ts'), 'other line\n');
  let view: OverlayView | undefined;
  const tui = createTui(32);
  const width = tui.terminal.columns;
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
  const commands = new Map<
    string,
    Parameters<ExtensionAPI['registerCommand']>[1]
  >();
  const on = vi.fn();
  const appendEntry = vi.fn();
  const api: Partial<ExtensionAPI> = {
    registerTool: vi.fn(),
    on,
    appendEntry,
    registerCommand(name, definition) {
      commands.set(name, definition);
    },
    events: { emit: vi.fn(), on: vi.fn() },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply command hooks only.
  const pi = api as ExtensionAPI;
  changes(pi);
  checkpoints(pi);
  const notify = vi.fn();
  const setStatus = vi.fn();
  const release = vi.fn();
  let listener: TerminalInputHandler | undefined;
  const context: object = {
    cwd,
    mode: 'tui',
    hasUI: true,
    isIdle: () => true,
    isProjectTrusted: () => trusted,
    sessionManager: {
      getBranch: () => [
        {
          type: 'custom',
          customType: 'agent:checkpoint',
          data: { path: 'example.ts', automatic: true },
        },
      ],
    },
    ui: {
      custom,
      notify,
      setStatus,
      select: (_title: string, items: Array<string>) =>
        Promise.resolve(items[0]),
      onTerminalInput(callback: TerminalInputHandler) {
        listener = callback;
        return release;
      },
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply fields used by these commands.
  const ctx = context as ExtensionCommandContext;
  async function emit(name: string, event: object = {}) {
    for (const [key, callback] of on.mock.calls) {
      if (key === name && typeof callback === 'function') {
        // oxlint-disable-next-line quality/no-reflect-apply -- Exercise the registered handler.
        await Reflect.apply(callback, undefined, [event, ctx]);
      }
    }
  }
  await emit('project_trust');
  await emit('session_start');
  function screen() {
    const lines = view?.render(width) ?? [];
    expect(problems(lines, width)).toEqual([]);
    return plain(lines).join('\n');
  }
  return {
    file,
    emit,
    notify,
    appendEntry,
    setStatus,
    release,
    cancel: (key: string) => listener?.(key),
    run(name: string, args = '') {
      const command = commands.get(name);
      if (!command) {
        throw new Error('Unregistered command ' + name);
      }
      return command.handler(args, ctx);
    },
    ready: (text: string) => vi.waitFor(() => expect(screen()).toContain(text)),
    press(...inputs: Array<string>) {
      for (const input of inputs) {
        expect(view).toBeDefined();
        view?.handleInput?.(input);
      }
    },
  };
}

test('browses changes and submits just the selected diff for review', async () => {
  const app = await harness();
  const result = app.run('changes');
  await app.ready('Git changes');
  app.press('j', 'k', enter);
  await app.ready('+first line');
  app.press(tab, enter);
  await app.ready('missing guard');
  expect(runReview).toHaveBeenCalledOnce();
  const prompt = vi.mocked(runReview).mock.calls[0]?.[1];
  expect(prompt).toContain('+first line');
  expect(prompt).not.toContain('other line');
  app.press(enter);
  await app.ready('Git changes');
  app.press('q');
  await result;
});

test.each([escape, '\u001b[27u', '\u001b[27;1;27~'])(
  'reviews marked changes and clears status and terminal input on cancellation with %j',
  async (key) => {
    const app = await harness();
    vi.mocked(runReview).mockImplementation(
      (_ctx, _prompt, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new Error('Cancelled')),
            { once: true },
          );
        }),
    );
    const result = app.run('review', 'logic');
    await app.ready('Select changes');
    app.press('j', ' ', tab, tab, enter);
    await vi.waitFor(() => expect(runReview).toHaveBeenCalledOnce());
    const prompt = vi.mocked(runReview).mock.calls[0]?.[1];
    expect(prompt).toContain('logic');
    expect(prompt).toContain('+other line');
    expect(prompt).not.toContain('first line');
    expect(app.cancel(key)).toEqual({ consume: true });
    await result;
    expect(app.release).toHaveBeenCalledOnce();
    expect(app.setStatus).toHaveBeenLastCalledWith('review', undefined);
  },
);

test('previews checkpoints, requires approval and detects intervening edits', async () => {
  const app = await harness();
  const save = app.run('checkpoint');
  await app.ready('Checkpoint files');
  app.press(' ', tab, enter);
  await save;
  expect(app.appendEntry).toHaveBeenCalledWith(
    'agent:checkpoint',
    expect.objectContaining({ path: 'example.ts', automatic: false }),
  );
  await writeFile(app.file, 'new content\n');
  const preview = app.run('checkpoints');
  await app.ready('-new content');
  app.press('q');
  await preview;
  const cancel = app.run('restore');
  await app.ready('+first line');
  app.press(escape);
  await cancel;
  expect(await readFile(app.file, 'utf8')).toBe('new content\n');
  const stale = app.run('restore');
  await app.ready('y approve');
  await writeFile(app.file, 'intervening edit\n');
  app.press('y');
  await stale;
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('changed since review'),
    'error',
  );
  expect(await readFile(app.file, 'utf8')).toBe('intervening edit\n');
  const restore = app.run('restore');
  await app.ready('y approve');
  app.press('y');
  await restore;
  expect(await readFile(app.file, 'utf8')).toBe('first line\n');
});

test('automatic captures store references only and warn on private paths', async () => {
  const app = await harness();
  await app.emit('tool_call', {
    toolName: 'write',
    input: { path: 'example.ts' },
  });
  await app.emit('tool_call', { toolName: 'edit', input: { path: '.env' } });
  expect(app.appendEntry).toHaveBeenCalledOnce();
  expect(JSON.stringify(app.appendEntry.mock.calls)).not.toContain(
    'first line',
  );
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('Checkpoint skipped'),
    'warning',
  );
  await app.run('checkpoint', 'other.ts');
  expect(app.appendEntry).toHaveBeenCalledTimes(2);
});

test('interactive commands require trusted workspaces', async () => {
  const app = await harness(false);
  for (const name of [
    'changes',
    'review',
    'checkpoint',
    'checkpoints',
    'restore',
  ]) {
    await app.run(name);
  }
  expect(app.notify).toHaveBeenCalledTimes(5);
  expect(app.appendEntry).not.toHaveBeenCalled();
  expect(runReview).not.toHaveBeenCalled();
});

test('interactive review all submits all displayed diffs and reports reviewer failure', async () => {
  const app = await harness();
  vi.mocked(runReview).mockRejectedValue(new Error('Unavailable reviewer'));
  const run = app.run('changes');
  await app.ready('Git changes');
  app.press(tab, enter);
  await app.ready('Select changes');
  app.press(tab, tab, tab, enter);
  await run;
  const prompt = vi.mocked(runReview).mock.calls[0]?.[1];
  expect(prompt).toContain('+first line');
  expect(prompt).toContain('+other line');
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('Unavailable reviewer'),
    'error',
  );
});

test('lists no checkpoints after a cancelled selection, and skips matching files', async () => {
  const app = await harness();
  const cancel = app.run('checkpoint');
  await app.ready('Checkpoint files');
  app.press(escape);
  await cancel;
  await app.run('checkpoints');
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('No saved checkpoints'),
    'info',
  );
  await app.run('checkpoint', 'example.ts');
  await app.run('restore');
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('matches this checkpoint'),
    'info',
  );
  expect(app.appendEntry).toHaveBeenCalledOnce();
});

test('previews distinct invalid UTF-8 bytes with both checksums', async () => {
  const file = join(root, 'bytes');
  await writeFile(file, Buffer.from([0xff]));
  const original = await captureFile(root, 'bytes');
  await writeFile(file, Buffer.from([0xfe]));
  const current = await captureFile(root, 'bytes');
  const preview = restorePreview(current, original);
  expect(preview).toContain(current.digest);
  expect(preview).toContain(original.digest);
});
