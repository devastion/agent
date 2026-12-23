import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vite-plus/test';
import { requireBuiltWorker, startWorker } from './worker-process.ts';

let root: string;

beforeAll(requireBuiltWorker);

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-worker-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const file = (path: string) => join(root, path);
const exists = (path: string) =>
  readFile(file(path)).then(
    () => true,
    () => false,
  );

describe.skipIf(!['darwin', 'linux'].includes(process.platform))(
  'sandbox worker',
  () => {
    it('creates a file only after the commit signal', async () => {
      const worker = startWorker(root, {
        name: 'write',
        args: { path: 'new.md', content: 'hello' },
      });

      expect(await worker.ready).toBe(true);
      expect(await exists('new.md')).toBe(false);

      const reply = await worker.commit();
      expect(reply.error).toBeUndefined();
      expect(await readFile(file('new.md'), 'utf8')).toBe('hello');
    });

    it.each([
      ['a different line', 'stop'],
      ['closed input', undefined],
    ])('does not write after cancellation by %s', async (_label, line) => {
      const worker = startWorker(root, {
        name: 'write',
        args: { path: 'new.md', content: 'hello' },
      });
      expect(await worker.ready).toBe(true);

      const reply = await worker.cancel(line);

      expect(reply.error).toBe('Sandbox mutation stopped before writing.');
      expect(await exists('new.md')).toBe(false);
    });

    it('leaves an edited file untouched until commit and after cancellation', async () => {
      await writeFile(file('notes.md'), 'one two');
      const request = {
        name: 'edit',
        args: { path: 'notes.md', edits: [{ oldText: 'one', newText: '1' }] },
      };

      const cancelled = startWorker(root, request);
      expect(await cancelled.ready).toBe(true);
      expect(await readFile(file('notes.md'), 'utf8')).toBe('one two');
      expect((await cancelled.cancel('stop')).error).toBe(
        'Sandbox mutation stopped before writing.',
      );
      expect(await readFile(file('notes.md'), 'utf8')).toBe('one two');

      const committed = startWorker(root, request);
      expect(await committed.ready).toBe(true);
      expect((await committed.commit()).error).toBeUndefined();
      expect(await readFile(file('notes.md'), 'utf8')).toBe('1 two');
    });

    it('refuses to overwrite without a reviewed version and reports it', async () => {
      await writeFile(file('notes.md'), 'original');
      const worker = startWorker(root, {
        name: 'write',
        args: { path: 'notes.md', content: 'replaced' },
      });
      expect(await worker.ready).toBe(true);

      const reply = await worker.commit();

      expect(reply.error).toContain('File already exists.');
      expect(reply.version).toMatch(/^\d+:\d+:\d+:\d+$/u);
      expect(await readFile(file('notes.md'), 'utf8')).toBe('original');
    });

    it('overwrites with the reviewed version after commit', async () => {
      await writeFile(file('notes.md'), 'original');
      const probe = startWorker(root, {
        name: 'write',
        args: { path: 'notes.md', content: 'replaced' },
      });
      await probe.ready;
      const { version } = await probe.commit();

      const worker = startWorker(root, {
        name: 'write',
        args: { path: 'notes.md', content: 'replaced' },
        expectedVersion: version,
      });
      expect(await worker.ready).toBe(true);
      expect(await readFile(file('notes.md'), 'utf8')).toBe('original');
      expect((await worker.commit()).error).toBeUndefined();
      expect(await readFile(file('notes.md'), 'utf8')).toBe('replaced');
    });

    it('never replaces an existing file with an exclusive export', async () => {
      await writeFile(file('export.html'), 'existing');
      const worker = startWorker(root, {
        name: 'write',
        args: {
          exclusive: true,
          path: file('export.html'),
          content: 'exported',
        },
      });
      expect(await worker.ready).toBe(true);

      const reply = await worker.commit();

      expect(reply.error).toMatch(/EEXIST/u);
      expect(await readFile(file('export.html'), 'utf8')).toBe('existing');
    });

    it('writes an exclusive export only after commit', async () => {
      const worker = startWorker(root, {
        name: 'write',
        args: {
          exclusive: true,
          path: file('export.html'),
          content: 'exported',
        },
      });
      expect(await worker.ready).toBe(true);
      expect(await exists('export.html')).toBe(false);

      expect((await worker.commit()).error).toBeUndefined();
      expect(await readFile(file('export.html'), 'utf8')).toBe('exported');
    });

    it('refuses a mutation started without the commit channel', async () => {
      const worker = startWorker(
        root,
        { name: 'write', args: { path: 'new.md', content: 'hello' } },
        { prepare: false },
      );

      const reply = await worker.response();

      expect(reply.error).toBe('Sandbox mutation requires a commit signal.');
      expect(await exists('new.md')).toBe(false);
    });

    it('reads without waiting for a commit', async () => {
      await writeFile(file('notes.md'), 'contents');
      const worker = startWorker(
        root,
        { name: 'read', args: { path: 'notes.md' } },
        { prepare: false },
      );

      const reply = await worker.response();

      expect(reply.result?.content).toEqual([
        { type: 'text', text: 'contents' },
      ]);
      expect(await worker.ready).toBe(false);
    });
  },
);
