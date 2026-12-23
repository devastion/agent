import { isRecord } from '@devastion/lib/diagnostics';
import type { FileSnapshot } from '@devastion/lib/files';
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
