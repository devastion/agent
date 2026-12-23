import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vite-plus/test';
import type { SandboxFileOperation } from '@devastion/lib';
import { createSandbox } from '../../extensions/sandbox/runtime.ts';
import { native, worker, workspace } from './macos-fixture.ts';

// Vitest clears every mock when a test starts, so overlapping tests record
// calls in plain arrays instead.
type Workspace = Awaited<ReturnType<typeof workspace>>;

async function pathTools(fixture: Workspace) {
  const prompts: Array<string> = [];
  const approver = {
    hasUI: false,
    ui: {
      confirm: async (title: string) => {
        prompts.push(title);
        return false;
      },
    },
  };
  const sandbox = await createSandbox(
    fixture.policyPath,
    fixture.cwd,
    worker,
    join(fixture.cwd, 'profile'),
  );
  async function bash(command: string) {
    const chunks: Array<Buffer> = [];
    const result = await sandbox.shell(approver).exec(command, fixture.cwd, {
      onData: (data) => chunks.push(data),
    });
    return { ...result, output: Buffer.concat(chunks).toString('utf8') };
  }
  return {
    prompts,
    bash,
    file: (name: SandboxFileOperation, args: object) =>
      sandbox.file(name, args, fixture.cwd, approver),
    [Symbol.asyncDispose]: () =>
      rm(sandbox.temporary, { recursive: true, force: true }),
  };
}

native(
  'Seatbelt lets shell and filesystem tools use the workspace',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    await using tools = await pathTools(fixture);
    const { bash, file, prompts } = tools;
    await expect(
      file('write', { path: 'example.txt', content: 'hello workspace' }),
    ).resolves.toMatchObject({
      content: [{ text: 'Successfully wrote to example.txt' }],
    });
    await expect(file('read', { path: 'example.txt' })).resolves.toMatchObject({
      content: [{ text: 'hello workspace' }],
    });
    const edit = {
      edits: [{ oldText: 'hello workspace', newText: 'edited workspace' }],
    };
    await expect(
      file('edit', { path: 'example.txt', ...edit }),
    ).resolves.toMatchObject({
      details: { diff: expect.stringContaining('edited workspace') },
    });
    await writeFile(
      join(fixture.cwd, 'many.txt'),
      'matching text\n'.repeat(50_000),
    );
    await Promise.all([
      expect(
        file('grep', { path: 'example.txt', pattern: 'edited workspace' }),
      ).resolves.toMatchObject({
        content: [{ text: expect.stringContaining('example.txt') }],
      }),
      expect(file('find', { pattern: 'example.txt' })).resolves.toMatchObject({
        content: [{ text: 'example.txt' }],
      }),
      expect(file('ls', {})).resolves.toMatchObject({
        content: [{ text: expect.stringContaining('example.txt') }],
      }),
      expect(
        bash(
          'cat example.txt; printf temp > "$TMPDIR/probe"; cat "$TMPDIR/probe"; node --version',
        ),
      ).resolves.toMatchObject({
        exitCode: 0,
        output: expect.stringMatching(/edited workspacetempv\d+/u),
      }),
      expect(file('read', { path: fixture.shared })).resolves.toMatchObject({
        content: [{ text: 'read-only dependency' }],
      }),
      expect(
        file('grep', { path: 'many.txt', pattern: 'matching', limit: 1 }),
      ).resolves.toMatchObject({
        details: { matchLimitReached: 1 },
      }),
    ]);
    expect(prompts).toEqual([]);
    await expect(
      readFile(join(fixture.cwd, 'example.txt'), 'utf8'),
    ).resolves.toBe('edited workspace');
  },
);

native(
  'Seatbelt blocks the same paths for shell and filesystem tools',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    await using tools = await pathTools(fixture);
    const { bash, file, prompts } = tools;
    const blockedPaths = [
      '.env',
      'dotenv-link',
      'restricted.txt',
      'restricted-link',
      'outside-link',
      fixture.outside,
    ];
    const commands = blockedPaths.map(
      (path) =>
        `if /bin/cat "${path}" || (printf changed > "${path}"); then exit 90; fi`,
    );
    await Promise.all([
      ...blockedPaths.map((path) =>
        expect(file('read', { path }), path).rejects.toThrow(),
      ),
      expect(
        file('edit', {
          path: 'restricted-link',
          edits: [{ oldText: 'private', newText: 'changed' }],
        }),
      ).rejects.toThrow(),
      expect(
        file('edit', {
          path: 'outside-link',
          edits: [{ oldText: 'outside', newText: 'changed' }],
        }),
      ).rejects.toThrow(),
      expect(bash(commands.join('\n'))).resolves.toMatchObject({
        exitCode: 0,
      }),
      expect(
        file('write', { path: fixture.outside, content: 'changed' }),
      ).rejects.toThrow(),
      expect(
        file('write', { path: fixture.shared, content: 'changed' }),
      ).rejects.toThrow(),
      expect(
        file('write', { path: 'outside-link', content: 'changed' }),
      ).rejects.toThrow(),
    ]);
    expect(prompts).toEqual([]);
    await expect(readFile(fixture.outside, 'utf8')).resolves.toBe('outside');
  },
);

native(
  'overwriting or deleting files needs an interactive approver',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    await using tools = await pathTools(fixture);
    const { bash, file, prompts } = tools;
    await writeFile(join(fixture.cwd, 'example.txt'), 'edited workspace');
    await expect(
      file('write', { path: 'example.txt', content: 'overwrite' }),
    ).rejects.toThrow('interactive approver');
    await expect(bash('rm -rf example.txt')).rejects.toThrow(
      'interactive approver',
    );
    expect(prompts).toEqual([]);
    await expect(
      readFile(join(fixture.cwd, 'example.txt'), 'utf8'),
    ).resolves.toBe('edited workspace');
  },
);
