import { createHash, randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { validSnapshot } from '@devastion/lib';
import type { FileSnapshot } from '@devastion/lib';

let lastTimestamp = 0;
const originalLifetime = 24 * 60 * 60 * 1000;
const checkpointIdPattern = /^(\d+)-(auto|manual)-([a-f0-9-]{36})\.json$/u;

export function checkpointMetadata(id: string) {
  const match = checkpointIdPattern.exec(id);
  return match
    ? { createdAt: Number(match[1]), automatic: match[2] === 'auto' }
    : undefined;
}

export async function checkpointStore(profile: string, cwd: string) {
  const workspace = await realpath(cwd);
  const parent = join(profile, 'checkpoints');
  const directory = join(
    parent,
    createHash('sha256').update(workspace).digest('hex'),
  );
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
      .filter((id) => checkpointMetadata(id) !== undefined)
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
      if ((checkpointMetadata(id)?.createdAt ?? 0) < since) {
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
    async remove(id: string) {
      if ((await list()).includes(id)) {
        await rm(join(directory, id), { force: true });
      }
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
