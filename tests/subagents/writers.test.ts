import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createEventBus,
  createLocalBashOperations,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { installWorkspaceTrust } from '@devastion/lib';
import { expect, onTestFinished, test, vi } from 'vite-plus/test';
import type { SandboxRuntime } from '../../extensions/sandbox/runtime.ts';
import { runChild } from '../../extensions/subagents/child.ts';
import type { Role } from '../../extensions/subagents/roles.ts';
import { installWriters } from '../../extensions/subagents/writers/index.ts';
import type { WriterOptions } from '../../extensions/subagents/writers/index.ts';
import { WriterStore } from '../../extensions/subagents/writers/store.ts';
import type {
  RunWriter,
  Writer,
} from '../../extensions/subagents/writers/store.ts';
import {
  applyPatch,
  createWriterClone,
  writerPatch,
} from '../../extensions/subagents/writers/workspace.ts';
import { createOverlay, plain } from '../../lib/tests/ui/harness.ts';

vi.mock(import('../../extensions/subagents/child.ts'), { spy: true });

const signal = new AbortController().signal;
const shell = createLocalBashOperations();

function git(cwd: string, ...args: Array<string>) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  });
}

async function createRepository() {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'writers-test-')));
  onTestFinished(() => rm(cwd, { recursive: true, force: true }));
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.name', 'Writer fixture');
  git(cwd, 'config', 'user.email', 'writers@example.invalid');
  await mkdir(join(cwd, 'src'));
  await writeFile(join(cwd, '.gitignore'), 'ignored\n');
  await writeFile(join(cwd, 'src/a.txt'), 'one\ntwo\nthree\n');
  await writeFile(join(cwd, 'src/deleted.txt'), 'old\n');
  await writeFile(join(cwd, 'src/moved.txt'), 'moved\n');
  git(cwd, 'add', '--all');
  git(cwd, 'commit', '-qm', 'Start');
  return cwd;
}

async function createClone(cwd: string) {
  const clone = await createWriterClone(cwd, signal);
  onTestFinished(() => clone.dispose());
  return clone;
}

test('clones uncommitted, staged and untracked files, but no private ones', async () => {
  const cwd = await createRepository();
  await writeFile(join(cwd, 'src/a.txt'), 'changed\n');
  await rm(join(cwd, 'src/deleted.txt'));
  await rename(join(cwd, 'src/moved.txt'), join(cwd, 'src/new name.txt'));
  await writeFile(join(cwd, "-it's\nodd"), 'odd');
  await writeFile(join(cwd, 'run.sh'), '#!/bin/sh\n');
  await chmod(join(cwd, 'run.sh'), 0o755);
  await symlink('src/a.txt', join(cwd, 'link'));
  await writeFile(join(cwd, 'staged.txt'), 'staged');
  git(cwd, 'add', 'staged.txt');
  await writeFile(join(cwd, 'ignored'), 'x');
  await writeFile(join(cwd, '.env'), 'private');
  const before = git(cwd, 'status', '--porcelain');

  const clone = await createClone(cwd);
  expect((await readdir(clone.root)).toSorted()).toEqual([
    "-it's\nodd",
    '.git',
    '.gitignore',
    'link',
    'run.sh',
    'src',
    'staged.txt',
  ]);
  expect((await readdir(join(clone.root, 'src'))).toSorted()).toEqual([
    'a.txt',
    'new name.txt',
  ]);
  await expect(readFile(join(clone.root, 'src/a.txt'), 'utf8')).resolves.toBe(
    'changed\n',
  );
  expect((await stat(join(clone.root, 'run.sh'))).mode & 0o111).toBe(0o111);
  await expect(readlink(join(clone.root, 'link'))).resolves.toBe('src/a.txt');
  expect(git(clone.root, 'status', '--porcelain')).toBe('');
  expect(git(cwd, 'status', '--porcelain')).toBe(before);
  // The starting state is not a change of the writer.
  await expect(writerPatch(clone, signal, shell)).resolves.toMatchObject({
    paths: [],
  });
});

test('refuses to start below the root of the repository', async () => {
  const cwd = await createRepository();
  await expect(createWriterClone(join(cwd, 'src'), signal)).rejects.toThrow(
    'root of the Git repository',
  );
});

test('applies text, binary, new and deleted files without touching the index', async () => {
  const cwd = await createRepository();
  await writeFile(join(cwd, 'src/a.txt'), 'one\ntwo\nthree\nlocal\n');
  git(cwd, 'add', 'src/a.txt');
  await writeFile(join(cwd, 'src/a.txt'), 'one\ntwo\nthree\nlocal\nmore\n');
  const index = git(cwd, 'ls-files', '--stage');
  const clone = await createClone(cwd);
  const binary = Buffer.from([0, 255, 1, 254, 10, 13]);
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  await writeFile(
    join(clone.root, 'src/a.txt'),
    'ONE\ntwo\nthree\nlocal\nmore\n',
  );
  await writeFile(join(clone.root, 'image.bin'), binary);
  await writeFile(join(clone.root, 'latin.txt'), latin);
  await writeFile(join(clone.root, '.env'), 'secret');
  await rm(join(clone.root, 'src/deleted.txt'));
  // A commit in the clone must not hide the changes.
  git(clone.root, 'add', '--all');
  git(
    clone.root,
    '-c',
    'user.name=x',
    '-c',
    'user.email=x',
    'commit',
    '-qm',
    'x',
  );

  const patch = await writerPatch(clone, signal, shell);
  expect(patch.paths).toEqual([
    'image.bin',
    'latin.txt',
    'src/a.txt',
    'src/deleted.txt',
  ]);
  expect(patch.text).not.toContain('secret');
  expect(patch.text).not.toContain('GIT binary patch');
  const confirm = vi.fn(() => Promise.resolve(false));
  await expect(applyPatch(cwd, patch, { signal, confirm })).resolves.toEqual({
    kind: 'declined',
  });
  await expect(readFile(join(cwd, 'src/a.txt'), 'utf8')).resolves.toMatch(
    /^one/u,
  );
  confirm.mockResolvedValue(true);
  await expect(applyPatch(cwd, patch, { signal, confirm })).resolves.toEqual({
    kind: 'applied',
  });
  await expect(readFile(join(cwd, 'src/a.txt'), 'utf8')).resolves.toBe(
    'ONE\ntwo\nthree\nlocal\nmore\n',
  );
  await expect(readFile(join(cwd, 'image.bin'))).resolves.toEqual(binary);
  await expect(readFile(join(cwd, 'latin.txt'))).resolves.toEqual(latin);
  await expect(stat(join(cwd, 'src/deleted.txt'))).rejects.toThrow('ENOENT');
  expect(git(cwd, 'ls-files', '--stage')).toBe(index);
});

test('changes nothing when one file of a patch does not fit', async () => {
  const cwd = await createRepository();
  const clone = await createClone(cwd);
  await writeFile(join(clone.root, 'src/a.txt'), 'theirs\ntwo\nthree\n');
  await writeFile(join(clone.root, 'added.txt'), 'added');
  const patch = await writerPatch(clone, signal, shell);
  await writeFile(join(cwd, 'src/a.txt'), 'ours\ntwo\nthree\n');
  const confirm = vi.fn(() => Promise.resolve(true));
  const result = await applyPatch(cwd, patch, { signal, confirm });
  expect(result).toMatchObject({
    kind: 'conflict',
    reason: expect.stringContaining('src/a.txt'),
  });
  expect(confirm).not.toHaveBeenCalled();
  await expect(stat(join(cwd, 'added.txt'))).rejects.toThrow('ENOENT');
});

function createStore(limit = 2) {
  const onEnd = vi.fn<(writer: Writer) => void>();
  const store = new WriterStore(limit, onEnd);
  onTestFinished(() => store.close());
  let paths: Array<string> = ['a'];
  function start(run: RunWriter, options: { merges?: number } = {}) {
    const dispose = vi.fn(() => Promise.resolve());
    const writer = store.start({
      role: 'implementer',
      task: 'Do it',
      workspace: {
        patch: () =>
          Promise.resolve({ paths, bytes: Buffer.from('x'), text: 'x' }),
        dispose,
      },
      run,
      ...options,
    });
    return { writer, dispose };
  }
  return {
    store,
    onEnd,
    start,
    setPaths(next: Array<string>) {
      paths = next;
    },
  };
}

const kinds = (store: WriterStore) =>
  store.list().map(({ state }) => state.kind);

const succeed: RunWriter = () => Promise.resolve('Report');

/** Runs until its signal aborts or `finish` is called. */
function pending() {
  const { promise, resolve } = Promise.withResolvers<string>();
  const run: RunWriter = (_task, runSignal) =>
    Promise.race([
      promise,
      new Promise<string>((_resolve, reject) => {
        runSignal.addEventListener('abort', () => reject(new Error('Stopped')));
      }),
    ]);
  return { run, finish: () => resolve('Report') };
}

test('runs a limited number of writers and keeps the order of the rest', async () => {
  const { store, onEnd, start } = createStore(1);
  const first = pending();
  const second = pending();
  start(first.run);
  start(second.run);
  const third = start(pending().run);
  await vi.waitFor(() =>
    expect(kinds(store)).toEqual(['running', 'queued', 'queued']),
  );
  first.finish();
  await vi.waitFor(() =>
    expect(kinds(store)).toEqual(['ready', 'running', 'queued']),
  );
  expect(onEnd).toHaveBeenCalledOnce();
  await store.stop(3);
  expect(third.dispose).toHaveBeenCalledOnce();
  second.finish();
  await vi.waitFor(() =>
    expect(kinds(store)).toEqual(['ready', 'ready', 'stopped']),
  );
});

test('removes the clone when there is nothing to review', async () => {
  const { store, start, setPaths } = createStore();
  setPaths([]);
  const unchanged = start(() => Promise.resolve('Nothing to do'));
  const failed = start(() => Promise.reject(new Error('No model')));
  await vi.waitFor(() => expect(kinds(store)).toEqual(['unchanged', 'failed']));
  expect(unchanged.writer.report).toBe('Nothing to do');
  expect(failed.writer.state).toEqual({ kind: 'failed', reason: 'No model' });
  await vi.waitFor(() => {
    expect(unchanged.dispose).toHaveBeenCalledOnce();
    expect(failed.dispose).toHaveBeenCalledOnce();
  });
  await expect(store.decide(1, 'applied')).rejects.toThrow('no patch');
});

test('keeps the earlier patch when a revision fails', async () => {
  const { store, start } = createStore();
  const run = vi
    .fn<RunWriter>()
    .mockResolvedValueOnce('First')
    .mockRejectedValueOnce(new Error('No model'))
    .mockResolvedValueOnce('Third');
  const { writer, dispose } = start(run);
  await vi.waitFor(() => expect(writer.state.kind).toBe('ready'));
  store.revise(1, 'Use a map');
  await vi.waitFor(() => expect(writer.report).toContain('No model'));
  expect(writer.state.kind).toBe('ready');
  store.revise(1, 'Use a map');
  await vi.waitFor(() => expect(writer.report).toBe('Third'));
  expect(run.mock.lastCall?.[0]).toBe('Use a map');
  expect(dispose).not.toHaveBeenCalled();
  await store.decide(1, 'rejected');
  expect(dispose).toHaveBeenCalledOnce();
});

test('closes a patch with its merge, and gives it back when that is rejected', async () => {
  const { store, start } = createStore();
  const original = start(succeed);
  await vi.waitFor(() => expect(kinds(store)).toEqual(['ready']));
  store.markConflict(1, 'a does not fit');
  start(succeed, { merges: 1 });
  expect(original.writer.state).toMatchObject({ kind: 'merging', by: 2 });
  await vi.waitFor(() => expect(kinds(store)).toEqual(['merging', 'ready']));
  await store.decide(2, 'rejected');
  expect(original.writer.state).toMatchObject({
    kind: 'ready',
    conflict: 'a does not fit',
  });
  start(succeed, { merges: 1 });
  await vi.waitFor(() =>
    expect(kinds(store)).toEqual(['merging', 'rejected', 'ready']),
  );
  await store.decide(3, 'applied');
  expect(kinds(store)).toEqual(['merged', 'rejected', 'applied']);
  expect(original.dispose).toHaveBeenCalledOnce();
});

test('stops writers and removes all clones when the session closes', async () => {
  const { store, onEnd, start } = createStore(2);
  const ready = start(succeed);
  await vi.waitFor(() => expect(kinds(store)).toEqual(['ready']));
  const running = start(pending().run);
  const queued = [start(pending().run), start(pending().run)];
  onEnd.mockClear();
  await store.close();
  for (const { dispose } of [ready, running, ...queued]) {
    expect(dispose).toHaveBeenCalledOnce();
  }
  expect(onEnd).not.toHaveBeenCalled();
});

const role = (name: string): Role => ({
  name,
  description: name,
  model: undefined,
  prompt: '',
  tools: ['read', 'edit'],
  canWrite: true,
});

type Handler = (
  event: object,
  context: ExtensionContext,
) => object | void | Promise<object | void>;

/** Runs the extension part with a real repository and a scripted child. */
async function createSession(
  child: (cwd: string, task: string) => Promise<string>,
  saveFiles: WriterOptions['saveFiles'] = () => Promise.resolve([]),
) {
  const cwd = await createRepository();
  vi.mocked(runChild).mockImplementation(async (request) => ({
    text: await child(request.cwd ?? '', request.task),
    outcome: 'success',
    usage: [],
    durationMs: 1,
  }));
  const handlers = new Map<string, Array<Handler>>();
  const sendMessage = vi.fn<ExtensionAPI['sendMessage']>();
  let review:
    | ((args: string, context: ExtensionCommandContext) => Promise<void>)
    | undefined;
  const api: object = {
    events: createEventBus(),
    sendMessage,
    on: (name: string, handler: Handler) => {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    registerCommand: (
      _name: string,
      { handler }: { handler: NonNullable<typeof review> },
    ) => {
      review = handler;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub only the API used by writers.
  const pi = api as ExtensionAPI;
  const screen = createOverlay(30);
  const notify = vi.fn();
  const input = vi.fn(() => Promise.resolve('Use capitals'));
  const setStatus = vi.fn();
  const stub: object = {
    cwd,
    mode: 'tui',
    hasUI: true,
    model: { provider: 'test', id: 'parent', api: 'test' },
    sessionManager: SessionManager.inMemory(cwd),
    isProjectTrusted: () => true,
    ui: { custom: screen.custom, notify, input, setStatus },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the context methods used by writers.
  const context = stub as ExtensionCommandContext;
  const emit = async (name: string) => {
    for (const handler of handlers.get(name) ?? []) {
      await handler({}, context);
    }
  };
  installWorkspaceTrust(pi);
  const disposed = vi.fn(() => Promise.resolve());
  const scoped: object = {
    redactor: { mask: (text: string) => text.replaceAll('hunter2', '***') },
    shell: () => shell,
    dispose: disposed,
  };
  const writers = installWriters(pi, {
    sandbox: undefined,
    childExtensions: () => [],
    previewSandbox: () =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The tests run without Seatbelt.
      Promise.resolve(scoped as SandboxRuntime),
    saveFiles,
    findRole: (_context, name) => Promise.resolve(role(name)),
    withContextFiles: true,
    openLimit: 2,
    parallelLimit: 2,
  });
  await emit('project_trust');
  await emit('session_start');
  onTestFinished(() => emit('session_shutdown'));
  const text = () => plain(screen.view?.render(100) ?? []).join('\n');
  return {
    cwd,
    writers,
    context,
    notify,
    disposed,
    text,
    messages: () =>
      sendMessage.mock.calls.map(([message, options]) => ({
        text: String(message.content),
        triggers: options?.triggerTurn === true,
      })),
    start: (...tasks: Array<string>) =>
      writers.start(
        context,
        tasks.map((task) => ({ role: role('implementer'), task })),
        signal,
      ),
    review: () => review?.('', context),
    async press(key: string, shows: string) {
      await vi.waitFor(() => expect(text()).toContain(shows));
      screen.view?.handleInput?.(key);
    },
  };
}

const onMac = test.skipIf(process.platform !== 'darwin');

onMac('wakes the model, and applies a patch after a checkpoint', async () => {
  const saveFiles = vi.fn<NonNullable<WriterOptions['saveFiles']>>(() =>
    Promise.resolve([]),
  );
  const session = await createSession(async (cwd) => {
    await writeFile(join(cwd, 'src/a.txt'), 'ONE hunter2\ntwo\nthree\n');
    return 'Changed it, hunter2';
  }, saveFiles);
  await expect(session.start('Use capitals')).resolves.toContain(
    'Started writer 1 (implementer).',
  );
  await vi.waitFor(() => expect(session.messages()).toHaveLength(1));
  expect(session.messages()[0]).toMatchObject({ triggers: true });
  expect(session.messages()[0]?.text).not.toContain('Changed it');
  const report = session.writers.describe(1);
  expect(report).toContain('1 file to review');
  expect(report).toContain('Changed it, ***');
  const closed = session.review();
  await session.press('a', '+ONE');
  await session.press('q', 'applied to 1 file');
  await closed;
  await expect(readFile(join(session.cwd, 'src/a.txt'), 'utf8')).resolves.toBe(
    'ONE hunter2\ntwo\nthree\n',
  );
  expect(saveFiles).toHaveBeenCalledExactlyOnceWith(session.context, [
    'src/a.txt',
  ]);
  expect(session.messages().at(-1)).toMatchObject({
    triggers: true,
    text: expect.stringContaining('applied the patch of writer 1'),
  });
  expect(session.disposed).toHaveBeenCalledOnce();
});

onMac('merges a patch that conflicts', async () => {
  const session = await createSession(async (cwd, task) => {
    const isMerge = task.includes('Why it does not apply');
    await writeFile(
      join(cwd, 'src/a.txt'),
      isMerge ? 'ours and theirs\ntwo\nthree\n' : 'theirs\ntwo\nthree\n',
    );
    return isMerge ? 'Merged both' : 'Changed it';
  });
  await session.start('Use theirs');
  await vi.waitFor(() => expect(session.messages()).toHaveLength(1));
  await writeFile(join(session.cwd, 'src/a.txt'), 'ours\ntwo\nthree\n');
  const closed = session.review();
  await session.press('a', '+theirs');
  await session.press('m', 'Conflicts:');
  await session.press('j', 'being merged by 2');
  await session.press('a', '+ours and theirs');
  await session.press('q', 'applied after a merge');
  await closed;
  await expect(readFile(join(session.cwd, 'src/a.txt'), 'utf8')).resolves.toBe(
    'ours and theirs\ntwo\nthree\n',
  );
});

onMac('sends a patch back with the feedback of the user', async () => {
  const tasks: Array<string> = [];
  const session = await createSession(async (cwd, task) => {
    tasks.push(task);
    await writeFile(join(cwd, 'src/a.txt'), `try ${tasks.length}\n`);
    return `Report ${tasks.length}`;
  });
  await session.start('Change it');
  await vi.waitFor(() => expect(session.messages()).toHaveLength(1));
  const closed = session.review();
  await session.press('s', '+try 1');
  await session.press('q', '+try 2');
  await closed;
  expect(tasks[1]).toContain('Report 1');
  expect(tasks[1]).toContain('Use capitals');
  expect(session.writers.describe(1)).toContain('+try 2');
});

onMac('limits the writers that work or wait for a review', async () => {
  const session = await createSession(() => Promise.resolve('Done'));
  await expect(session.start('a', 'b', 'c')).rejects.toThrow('At most 2');
  const readOnly = { ...role('scout'), canWrite: false };
  await expect(
    session.writers.start(
      session.context,
      [{ role: readOnly, task: 'x' }],
      signal,
    ),
  ).rejects.toThrow('cannot change files');
});
