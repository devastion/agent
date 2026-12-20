import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function replaceFile(
  path: string,
  content: string,
  commit: () => Promise<void>,
) {
  // Resolve a symlink once and replace its target. Opening for writing also
  // enforces file permissions when the parent directory is writable.
  const target = await realpath(path);
  const original = await open(
    target,
    constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  let info;
  try {
    info = await original.stat({ bigint: true });
  } finally {
    await original.close();
  }
  if (!info.isFile()) {
    throw new Error('Sandbox writes require a regular file.');
  }
  if (info.nlink !== 1n) {
    throw new Error('Cannot replace a file with multiple hard links.');
  }

  const temporary = join(dirname(target), `.agent-write-${randomUUID()}`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(content);
      const created = await file.stat({ bigint: true });
      if (created.uid !== info.uid || created.gid !== info.gid) {
        await file.chown(Number(info.uid), Number(info.gid));
      }
      await file.chmod(Number(info.mode & 0o777n));
      await file.sync();
    } finally {
      await file.close();
    }
    await commit();
    const current = await lstat(target, { bigint: true });
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      current.ctimeNs !== info.ctimeNs ||
      current.size !== info.size ||
      (await realpath(path)) !== target
    ) {
      throw new Error(
        'The destination changed before the write. Read the file again.',
      );
    }
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
