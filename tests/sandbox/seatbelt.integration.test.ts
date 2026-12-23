import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vite-plus/test';
import { seatbeltProfile } from '../../extensions/sandbox/seatbelt-profile.ts';
import type { SandboxPolicy } from '../../extensions/sandbox/policy.ts';
import { workerClient } from '../../extensions/sandbox/worker/client.ts';
import { requireBuiltWorker, workerPath } from './worker-process.ts';

let base: string;
let workspace: string;
let outside: string;
let temporary: string;
let call: ReturnType<typeof workerClient>;

const policy: SandboxPolicy = {
  network: 'deny',
  destructiveCommands: 'ask',
  extraReadPaths: [],
  deniedPaths: [],
  allowedEnvironmentVariables: [],
  redactEnvironmentVariables: [],
  redactionFile: null,
  protectRepository: true,
};

const exists = (path: string) =>
  readFile(path).then(
    () => true,
    () => false,
  );

beforeAll(requireBuiltWorker);

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'agent-seatbelt-')));
  workspace = join(base, 'workspace');
  outside = join(base, 'outside');
  temporary = join(base, 'temporary');
  await Promise.all(
    [workspace, temporary, join(outside, 'denied')].map((path) =>
      mkdir(path, { recursive: true }),
    ),
  );
  await mkdir(join(workspace, '.agents', 'skills'), { recursive: true });
  await mkdir(join(workspace, '.git', 'hooks'), { recursive: true });
  await writeFile(join(outside, 'visible.txt'), 'visible');
  await writeFile(join(outside, 'denied', 'hidden.txt'), 'hidden');
  await writeFile(join(workspace, 'denied.txt'), 'hidden in workspace');
  await writeFile(join(base, 'stray.txt'), 'not on any read path');
  call = await client({});
});

async function client(overrides: Partial<SandboxPolicy>) {
  const profile = seatbeltProfile(
    {
      ...policy,
      extraReadPaths: [outside],
      deniedPaths: [join(outside, 'denied'), join(workspace, 'denied.txt')],
      ...overrides,
    },
    {
      workspace,
      temporary,
      runtimePaths: [
        dirname(dirname(await realpath(process.execPath))),
        dirname(dirname(await realpath(workerPath))),
      ],
      privatePaths: [],
      skillPaths: [],
      userFiles: [],
      hookPaths: [],
      network: false,
    },
  );
  return workerClient(workerPath, profile, {
    PATH: '/usr/bin:/bin',
    HOME: workspace,
    TMPDIR: temporary,
  });
}

const denied = { error: expect.stringMatching(/EPERM|not permitted/u) };

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const write = (path: string, content = 'written') =>
  call('write', { path, content }, workspace, undefined);
const read = (path: string) => call('read', { path }, workspace, undefined);

describe.skipIf(process.platform !== 'darwin')(
  'Seatbelt worker profile',
  () => {
    it('writes ordinary workspace files', async () => {
      expect(await write('notes.md')).toEqual({
        result: expect.objectContaining({ content: expect.any(Array) }),
      });
      expect(await readFile(join(workspace, 'notes.md'), 'utf8')).toBe(
        'written',
      );
    });

    it.each([
      '.agents/skills/injected/SKILL.md',
      '.agents/settings.json',
      '.git/hooks/pre-commit',
      '.git/config',
    ])('refuses to write %s', async (path) => {
      const reply = await write(path);

      expect(reply).toEqual(denied);
      expect(await exists(join(workspace, path))).toBe(false);

      // Control: the same write succeeds once repository protection is off.
      const unprotected = await client({ protectRepository: false });
      expect(
        await unprotected(
          'write',
          { path, content: 'x' },
          workspace,
          undefined,
        ),
      ).toEqual({ result: expect.anything() });
    });

    it('reads an extra read path', async () => {
      const reply = await read(join(outside, 'visible.txt'));
      expect(reply).toEqual({
        result: expect.objectContaining({
          content: [{ type: 'text', text: 'visible' }],
        }),
      });
    });

    it.each([
      ['a denied directory', () => join(outside, 'denied', 'hidden.txt')],
      ['a denied workspace file', () => join(workspace, 'denied.txt')],
      ['a file outside every read path', () => join(base, 'stray.txt')],
    ])('refuses to read %s', async (_label, path) => {
      expect(await read(path())).toEqual(denied);

      // Control: the file is readable without the sandbox restrictions.
      const open = await client({ deniedPaths: [], extraReadPaths: [base] });
      expect(
        await open('read', { path: path() }, workspace, undefined),
      ).toEqual({
        result: expect.anything(),
      });
    });

    it('reports a denied path through inspect', async () => {
      const reply = await call<{ read: string }>(
        'inspect',
        join(outside, 'denied', 'hidden.txt'),
        workspace,
        undefined,
      );
      expect(reply).toEqual({
        result: expect.objectContaining({
          details: expect.objectContaining({ read: 'denied' }),
        }),
      });
    });
  },
);
