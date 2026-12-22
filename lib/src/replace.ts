import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Writes the content beside the target and renames it into place, so readers
 * never see half a file. `confirm` runs last and throws to keep the target.
 */
export async function replaceAtomically(
  target: string,
  content: string | Uint8Array,
  {
    mode,
    owner,
    confirm,
  }: {
    mode: number;
    owner?: { uid: number; gid: number } | undefined;
    confirm: () => Promise<void>;
  },
) {
  const temporary = join(dirname(target), `.agent-write-${randomUUID()}`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(content);
      const created = await file.stat();
      if (owner && (created.uid !== owner.uid || created.gid !== owner.gid)) {
        await file.chown(owner.uid, owner.gid);
      }
      await file.chmod(mode);
      await file.sync();
    } finally {
      await file.close();
    }
    await confirm();
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
