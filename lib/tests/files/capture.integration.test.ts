import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { captureFile, isValidSnapshot } from '../../files/file-snapshots.ts';

const limit = 2 * 1024 * 1024;
let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-capture-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const file = (path: string) => join(root, path);
const linked = 'Checkpoints require regular files without links.';
const refused = 'Unsupported checkpoint path.';

describe.skipIf(process.platform === 'win32')('captureFile', () => {
  it('captures a regular file with its content and mode', async () => {
    await mkdir(file('src'));
    await writeFile(file('src/a.ts'), 'export {};\n');
    await chmod(file('src/a.ts'), 0o640);

    const snapshot = await captureFile(root, 'src/a.ts');

    expect(snapshot).toMatchObject({
      path: 'src/a.ts',
      mode: 0o640,
      bytes: Buffer.from('export {};\n').toString('base64'),
    });
    expect(isValidSnapshot(snapshot)).toBe(true);
  });

  it('captures a missing file as absent', async () => {
    const snapshot = await captureFile(root, 'missing/new.ts');

    expect(snapshot).toMatchObject({
      path: 'missing/new.ts',
      mode: 0,
      bytes: null,
    });
    expect(isValidSnapshot(snapshot)).toBe(true);
  });

  it('accepts a file of exactly 2 MiB', async () => {
    await writeFile(file('big.bin'), Buffer.alloc(limit, 1));

    const snapshot = await captureFile(root, 'big.bin');

    expect(Buffer.from(snapshot.bytes!, 'base64')).toHaveLength(limit);
    expect(isValidSnapshot(snapshot)).toBe(true);
  });

  it('rejects a file one byte over 2 MiB', async () => {
    await writeFile(file('big.bin'), Buffer.alloc(limit + 1, 1));

    await expect(captureFile(root, 'big.bin')).rejects.toThrow(
      'Checkpoints require regular files up to 2 MiB.',
    );
  });

  it('rejects a directory', async () => {
    await mkdir(file('dir'));
    await expect(captureFile(root, 'dir')).rejects.toThrow(linked);
  });

  it('rejects a symlink to a file', async () => {
    await writeFile(file('target.md'), 'target');
    await symlink('target.md', file('link.md'));
    await expect(captureFile(root, 'link.md')).rejects.toThrow(linked);
  });

  it('rejects a dangling symlink', async () => {
    await symlink('nowhere.md', file('link.md'));
    await expect(captureFile(root, 'link.md')).rejects.toThrow(linked);
  });

  it('rejects a file below a symlinked directory', async () => {
    await mkdir(file('real'));
    await writeFile(file('real/a.md'), 'a');
    await symlink('real', file('alias'));
    await expect(captureFile(root, 'alias/a.md')).rejects.toThrow(linked);
  });

  it('rejects a hard-linked file', async () => {
    await writeFile(file('a.md'), 'a');
    await link(file('a.md'), file('b.md'));
    await expect(captureFile(root, 'a.md')).rejects.toThrow(linked);
  });

  it.each([
    ['an empty path', ''],
    ['a parent path', '../outside.md'],
    ['an absolute path', '/etc/hosts'],
    ['a non-normalized path', 'src/../a.md'],
    ['a Git path', '.git/config'],
    ['a nested Git path', 'sub/.GIT/HEAD'],
    ['a private file', '.env'],
    ['a private key', 'keys/id_ed25519'],
    ['a control character', 'a\u0007.md'],
    ['a format character', 'a\u202e.md'],
  ])('refuses %s', async (_label, path) => {
    await expect(captureFile(root, path)).rejects.toThrow(refused);
  });
});
