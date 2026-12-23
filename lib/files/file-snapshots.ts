import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { classifyProjectFile } from './project-paths.ts';
import { hasErrorCode, isRecord } from '../diagnostics/records-and-errors.ts';
import type { ApprovalContext, Sandbox } from '../permissions/sandbox.ts';
import { replaceFileAtomically } from './atomic-write.ts';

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

export function snapshotFromBytes(
  path: string,
  mode: number,
  bytes: Buffer | null,
): FileSnapshot {
  if (bytes && bytes.length > limit) {
    throw new Error('Checkpoints require regular files up to 2 MiB.');
  }
  return snapshot(path, mode & 0o777, bytes?.toString('base64') ?? null);
}

export function isValidSnapshot(value: unknown): value is FileSnapshot {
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

async function destination(cwd: string, path: string) {
  const root = await realpath(cwd);
  const state = await classifyProjectFile(root, path);
  if (state === 'refused') {
    throw new Error('Unsupported checkpoint path.');
  }
  if (state === 'linked') {
    throw new Error('Checkpoints require regular files without links.');
  }
  return join(root, path);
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

export async function captureThrough(
  sandbox: Sandbox | undefined,
  cwd: string,
  path: string,
  approver: ApprovalContext,
  signal?: AbortSignal,
): Promise<FileSnapshot | undefined> {
  signal?.throwIfAborted();
  const file = sandbox
    ? (await sandbox.file<unknown>('snapshot', { path }, cwd, approver, signal))
        .details
    : await captureFile(cwd, path);
  signal?.throwIfAborted();
  return isValidSnapshot(file) && file.path === path ? file : undefined;
}

export async function restoreFile(
  cwd: string,
  original: FileSnapshot,
  expected: string,
  commit: () => Promise<void>,
) {
  if (!isValidSnapshot(original)) {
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
  const target = await destination(cwd, path);
  if (bytes === null) {
    await commit();
    await check();
    await unlink(target);
    return;
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await replaceFileAtomically(target, Buffer.from(bytes, 'base64'), {
    mode,
    owner: current.bytes === null ? undefined : await lstat(target),
    confirm: async () => {
      await commit();
      await check();
    },
  });
}
