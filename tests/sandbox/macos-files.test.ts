import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { isRecord } from '@devastion/lib';
import type { SandboxFileOperation } from '@devastion/lib';
import { expect } from 'vite-plus/test';
import { createSandbox } from '../../extensions/sandbox/runtime.ts';
import { native, worker, workspace } from './macos-fixture.ts';

// Vitest clears every mock when a test starts, so overlapping tests record
// calls in plain arrays instead.
native(
  'overwrite approval applies only to the version seen before the prompt',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    const path = join(fixture.cwd, 'draft');
    await writeFile(path, 'original');
    let prompts = 0;
    const confirm = async () => {
      prompts++;
      if (prompts === 1) {
        await writeFile(path, 'new edit');
      }
      return true;
    };
    const overwrite = () =>
      sandbox.file('write', { path, content: 'replacement' }, fixture.cwd, {
        hasUI: true,
        ui: { confirm },
      });
    try {
      await expect(overwrite()).rejects.toThrow('changed');
      expect(await readFile(path, 'utf8')).toBe('new edit');
      await overwrite();
      expect(await readFile(path, 'utf8')).toBe('replacement');
      expect(prompts).toBe(2);
    } finally {
      await rm(sandbox.temporary, { recursive: true, force: true });
    }
  },
);

native(
  'the write worker rejects non-regular files before requesting commit',
  { concurrent: true, timeout: 60_000 },
  async () => {
    const child = spawn(process.execPath, [worker, '--prepare-mutation'], {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      signal: AbortSignal.timeout(25_000),
    });
    const closed = once(child, 'close');
    const output = text(child.stdout);
    let commitRequests = 0;
    child.stdio[3]?.on('data', () => {
      commitRequests++;
    });
    child.stdin.end(
      JSON.stringify({
        name: 'write',
        args: { path: '/dev/null', content: 'fixture' },
        expectedVersion: 'fixture',
      }) + '\n',
    );
    await expect(closed).resolves.toEqual([0, null]);
    expect(JSON.parse(await output)).toMatchObject({
      error: 'Sandbox writes require a regular file.',
    });
    expect(commitRequests).toBe(0);
  },
);

native(
  'sandboxed image reads honor resize settings and model limits',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    try {
      const data =
        'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';
      await writeFile(
        join(fixture.cwd, 'sample.png'),
        Buffer.from(data, 'base64'),
      );
      const approver = { hasUI: false, ui: { confirm: async () => false } };
      const read = (autoResizeImages: boolean) =>
        sandbox.file(
          'read',
          { path: 'sample.png' },
          fixture.cwd,
          approver,
          undefined,
          { autoResizeImages, resizeOptions: { maxWidth: 2, maxHeight: 2 } },
        );
      const [original, resized] = await Promise.all([read(false), read(true)]);
      expect(original.content).toContainEqual({
        type: 'image',
        data,
        mimeType: 'image/png',
      });
      expect(resized.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining('displayed at 2x2'),
      });
    } finally {
      await rm(sandbox.temporary, { recursive: true, force: true });
    }
  },
);

native(
  'checkpoint worker respects denied paths, restore approvals and exclusive exports',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    let prompts = 0;
    let answer = false;
    const confirm = async () => {
      prompts++;
      return answer;
    };
    const approver = { hasUI: true, ui: { confirm } };
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    const file = (name: SandboxFileOperation, args: object) =>
      sandbox.file(name, args, fixture.cwd, approver);
    await expect(
      file('snapshot', { path: 'restricted.txt' }),
    ).rejects.toThrow();
    const path = 'checked.txt';
    const original = (await file('snapshot', { path })).details;
    await file('write', { path, content: 'test', exclusive: true });
    await expect(
      file('write', { path, content: 'replace', exclusive: true }),
    ).rejects.toThrow();
    expect(prompts).toBe(0);
    const current = (await file('snapshot', { path })).details;
    if (!isRecord(current)) {
      throw new Error('Missing snapshot');
    }
    const args = { original, expected: current['digest'] };
    await expect(file('restore', args)).rejects.toThrow('declined');
    expect(await readFile(join(fixture.cwd, path), 'utf8')).toBe('test');
    answer = true;
    await file('restore', args);
    await expect(readFile(join(fixture.cwd, path))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  },
);
