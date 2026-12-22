import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { isPathWithin, privatePath } from './path.ts';
import { hasErrorCode, isRecord } from './record.ts';

export interface FileSnapshot {
  path: string;
  mode: number;
  bytes: string | null;
  digest: string;
}

const limit = 2 * 1024 * 1024;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
function snapshot(
  path: string,
  mode: number,
  bytes: string | null,
): FileSnapshot {
  return {
    path,
    mode,
    bytes,
    digest: hash(JSON.stringify([path, mode, bytes])),
  };
}

export function validSnapshot(value: unknown): value is FileSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  const path = value['path'],
    mode = value['mode'],
    bytes = value['bytes'];
  return (
    typeof path === 'string' &&
    typeof mode === 'number' &&
    Number.isInteger(mode) &&
    mode >= 0 &&
    mode <= 0o777 &&
    (bytes === null ||
      (typeof bytes === 'string' &&
        bytes.length <= Math.ceil(limit / 3) * 4)) &&
    value['digest'] === snapshot(path, mode, bytes).digest
  );
}

async function destination(cwd: string, path: string, createParents = false) {
  const root = await realpath(cwd);
  const target = resolve(root, path);
  if (
    !isPathWithin(root, target) ||
    relative(root, target) !== path ||
    !path ||
    privatePath(path) ||
    path.split('/').includes('.git') ||
    /[\p{Cc}\p{Cf}]/u.test(path)
  ) {
    throw new Error('Unsupported checkpoint path.');
  }
  let current = root;
  for (const part of path.split('/')) {
    current = join(current, part);
    let info = await lstat(current).catch((error: unknown) => {
      if (hasErrorCode(error, 'ENOENT')) {
        return undefined;
      }
      throw error;
    });
    if (!info && createParents && current !== target) {
      await mkdir(current, { mode: 0o700 });
      info = await lstat(current);
    }
    if (!info) {
      break;
    }
    if (
      info.isSymbolicLink() ||
      (current === target && (!info.isFile() || info.nlink !== 1))
    ) {
      throw new Error('Checkpoints require regular files without links.');
    }
  }
  return target;
}

export async function captureFile(cwd: string, path: string) {
  const target = await destination(cwd, path);
  const file = await open(
    target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error: unknown) => {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  });
  if (!file) {
    return snapshot(path, 0, null);
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > limit) {
      throw new Error('Checkpoints require regular files up to 2 MiB.');
    }
    const data = await file.readFile();
    if (data.length > limit) {
      throw new Error('File grew during capture.');
    }
    return snapshot(path, info.mode & 0o777, data.toString('base64'));
  } finally {
    await file.close();
  }
}

export async function restoreFile(
  cwd: string,
  original: FileSnapshot,
  expected: string,
  commit: () => Promise<void>,
) {
  if (!validSnapshot(original)) {
    throw new Error('Damaged checkpoint.');
  }
  const { path, bytes, mode } = original;
  async function check() {
    const current = await captureFile(cwd, path);
    if (current.digest !== expected) {
      throw new Error('File changed since review. Review again.');
    }
    return current;
  }
  const current = await check();
  if (original.digest === expected) {
    return;
  }
  const target = await destination(cwd, path, bytes !== null);
  if (bytes === null) {
    await commit();
    await check();
    await unlink(target);
    return;
  }
  const dir = dirname(target);
  const temporary = join(dir, '.agent-restore-' + randomUUID());
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(Buffer.from(bytes, 'base64'));
      if (current.bytes !== null) {
        const info = await lstat(target);
        const created = await file.stat();
        if (created.uid !== info.uid || created.gid !== info.gid) {
          await file.chown(info.uid, info.gid);
        }
      }
      await file.chmod(mode);
      await file.sync();
    } finally {
      await file.close();
    }
    await commit();
    await check();
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

let lastTimestamp = 0;
const originalLifetime = 24 * 60 * 60 * 1000;

export async function checkpointStore(profile: string, cwd: string) {
  const workspace = await realpath(cwd);
  const parent = join(profile, 'checkpoints');
  const directory = join(parent, hash(workspace));
  await mkdir(profile, { recursive: true, mode: 0o700 });
  for (const dir of [parent, directory]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const info = await lstat(dir);
    if (
      !info.isDirectory() ||
      (info.mode & 0o077) !== 0 ||
      info.uid !== process.getuid?.()
    ) {
      throw new Error('Checkpoint directory must be private.');
    }
  }
  async function list() {
    return (await readdir(directory))
      .filter((id) => /^\d+-(?:auto|manual)-[a-f0-9-]{36}\.json$/u.test(id))
      .sort()
      .reverse();
  }
  async function read(id: string) {
    const data: unknown = JSON.parse(
      await readFile(join(directory, id), 'utf8'),
    );
    if (!validSnapshot(data)) {
      throw new Error('Damaged checkpoint.');
    }
    return data;
  }
  /** Finds the first snapshot of each file from the last day, so a long run keeps its originals. */
  async function dailyOriginals(expired: ReadonlyArray<string>) {
    const originals = new Map<string, string>();
    const since = Date.now() - originalLifetime;
    for (const id of expired.toReversed()) {
      if (Number(id.split('-')[0]) < since) {
        continue;
      }
      const file = await read(id).catch(() => undefined);
      if (file && !originals.has(file.path)) {
        originals.set(file.path, id);
      }
    }
    return new Set(originals.values());
  }
  return {
    list,
    async load(id: string) {
      if (!(await list()).includes(id)) {
        throw new Error('Checkpoint unavailable.');
      }
      return read(id);
    },
    async save(data: FileSnapshot, automatic: boolean, retention: number) {
      if (!validSnapshot(data)) {
        throw new Error('Invalid snapshot.');
      }
      // Publish only complete snapshots. Keep successive saves ordered even
      // when the clock returns the same millisecond twice.
      const temporary = join(directory, '.' + randomUUID());
      let id: string;
      try {
        await writeFile(temporary, JSON.stringify(data), {
          flag: 'wx',
          mode: 0o600,
        });
        lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
        id = `${lastTimestamp}-${automatic ? 'auto' : 'manual'}-${randomUUID()}.json`;
        await rename(temporary, join(directory, id));
      } finally {
        await rm(temporary, { force: true });
      }
      if (automatic) {
        // All sessions rank the same IDs identically. Concurrent pruners
        // can safely remove the same expired files.
        const expired = (await list())
          .filter((name) => name.includes('-auto-'))
          .slice(retention);
        const originals = await dailyOriginals(expired);
        await Promise.all(
          expired
            .filter((name) => !originals.has(name))
            .map((name) => rm(join(directory, name), { force: true })),
        );
      }
      return id;
    },
  };
}
