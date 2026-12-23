import { isRecord } from '@devastion/lib';
import type { FileSnapshot } from '@devastion/lib';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface RewindFile {
  current: FileSnapshot;
  original: FileSnapshot;
}

export function selectRewindFiles(
  files: ReadonlyArray<RewindFile>,
  selectedPaths: ReadonlySet<string>,
) {
  return files.filter(({ original }) => selectedPaths.has(original.path));
}

/**
 * Finds the first checkpoint of each file after an entry. It holds the file as
 * it was at that entry. Returns nothing when the entry is on another branch,
 * because checkpoints only lead back.
 */
export function firstCheckpoints(
  branch: ReadonlyArray<SessionEntry>,
  entryId: string | null,
) {
  const index = branch.findIndex(({ id }) => id === entryId);
  if (entryId !== null && index === -1) {
    return [];
  }
  const first = new Map<string, string>();
  for (const entry of branch.slice(index + 1)) {
    if (
      entry.type !== 'custom' ||
      entry.customType !== 'agent:checkpoint' ||
      !isRecord(entry.data)
    ) {
      continue;
    }
    const { id, path } = entry.data;
    if (
      typeof id === 'string' &&
      typeof path === 'string' &&
      !first.has(path)
    ) {
      first.set(path, id);
    }
  }
  return [...first.values()];
}
