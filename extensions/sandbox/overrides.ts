import { lstatSync, readFileSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { hasErrorCode, isRecord } from '@devastion/lib/diagnostics';
import { replaceFileAtomically } from '@devastion/lib/files';
import type { SandboxPolicy } from './policy.ts';
import { parsePolicy } from './policy.ts';

export const editableFields = [
  'extraReadPaths',
  'deniedPaths',
  'allowedEnvironmentVariables',
  'redactEnvironmentVariables',
] as const;
export type EditableField = (typeof editableFields)[number];
export type SandboxMode = 'on' | 'off';
export interface SandboxOverrides {
  version: 1;
  mode: SandboxMode | null;
  extraReadPaths: Array<string>;
  deniedPaths: Array<string>;
  allowedEnvironmentVariables: Array<string>;
  redactEnvironmentVariables: Array<string>;
}

export const overridesPath = (agentDir: string) =>
  join(agentDir, 'sandbox-overrides.json');

export function emptyOverrides(): SandboxOverrides {
  return {
    version: 1,
    mode: null,
    extraReadPaths: [],
    deniedPaths: [],
    allowedEnvironmentVariables: [],
    redactEnvironmentVariables: [],
  };
}

export function parseOverrides(input: unknown): SandboxOverrides {
  if (!isRecord(input) || input['version'] !== 1) {
    throw new Error('Invalid sandbox overrides: unsupported format.');
  }
  const keys = new Set<string>(['version', 'mode', ...editableFields]);
  if (Object.keys(input).some((key) => !keys.has(key))) {
    throw new Error('Invalid sandbox overrides: unknown field.');
  }
  const mode = input['mode'] ?? null;
  if (mode !== null && mode !== 'on' && mode !== 'off') {
    throw new Error('Invalid sandbox overrides: mode.');
  }
  const candidate = Object.fromEntries(
    editableFields.map((field) => [
      field,
      input[field] === undefined ? [] : input[field],
    ]),
  );
  const validated = parsePolicy({
    network: 'ask',
    destructiveCommands: 'ask',
    protectRepository: true,
    redactionFile: null,
    ...candidate,
  });
  return {
    ...emptyOverrides(),
    mode,
    ...Object.fromEntries(
      editableFields.map((field) => [field, validated[field]]),
    ),
  };
}

function fingerprint(agentDir: string): string {
  const path = overridesPath(agentDir);
  try {
    const metadata = lstatSync(path, { bigint: true });
    if (
      !metadata.isFile() ||
      metadata.nlink !== 1n ||
      metadata.uid !== BigInt(process.getuid?.() ?? metadata.uid)
    ) {
      throw new Error('sandbox overrides must be a user-owned regular file.');
    }
    return `${metadata.dev}:${metadata.ino}:${metadata.size}:${metadata.mtimeNs}:${metadata.mode}`;
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return 'missing';
    }
    if (error instanceof Error && error.message.includes('sandbox overrides')) {
      throw error;
    }
    throw new Error('Could not inspect sandbox overrides.', { cause: error });
  }
}

export function loadOverrides(agentDir: string): SandboxOverrides {
  const path = overridesPath(agentDir);
  try {
    fingerprint(agentDir);
    return parseOverrides(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return emptyOverrides();
    }
    if (error instanceof SyntaxError) {
      throw new Error('Invalid sandbox overrides JSON.', { cause: error });
    }
    if (
      error instanceof Error &&
      error.message.startsWith('Invalid sandbox overrides')
    ) {
      throw error;
    }
    throw new Error('Could not read sandbox overrides.', { cause: error });
  }
}

const writes = new Map<string, Promise<void>>();
export async function saveOverrides(
  agentDir: string,
  next: SandboxOverrides,
  expected: SandboxOverrides,
  confirm: () => boolean | Promise<boolean> = () => true,
): Promise<void> {
  const path = overridesPath(agentDir);
  const candidate = parseOverrides(next);
  const validatedExpected = parseOverrides(expected);
  const previous = writes.get(path) ?? Promise.resolve();
  const result = previous.then(async () => {
    const lockPath = join(agentDir, '.sandbox-overrides.lock');
    let lock;
    try {
      lock = await open(lockPath, 'wx', 0o600);
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) {
        throw new Error(
          'Sandbox overrides are being changed by another process. Retry after it finishes.',
          { cause: error },
        );
      }
      throw new Error('Could not lock sandbox overrides.', { cause: error });
    }
    try {
      const before = loadOverrides(agentDir);
      const beforeFingerprint = fingerprint(agentDir);
      if (JSON.stringify(before) !== JSON.stringify(validatedExpected)) {
        throw new Error(
          'Sandbox overrides changed in another session. Reload and retry.',
        );
      }
      if (!(await confirm())) {
        throw new Error('Sandbox override change was cancelled.');
      }
      if (fingerprint(agentDir) !== beforeFingerprint) {
        throw new Error(
          'Sandbox overrides changed in another session. Reload and retry.',
        );
      }
      await replaceFileAtomically(
        path,
        JSON.stringify(candidate, null, 2) + '\n',
        {
          mode: 0o600,
          confirm: async () => {
            if (fingerprint(agentDir) !== beforeFingerprint) {
              throw new Error(
                'Sandbox overrides changed in another session. Reload and retry.',
              );
            }
          },
        },
      );
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  });
  const barrier = result.then(
    () => undefined,
    () => undefined,
  );
  writes.set(path, barrier);
  try {
    await result;
  } finally {
    if (writes.get(path) === barrier) {
      writes.delete(path);
    }
  }
}

export function mergePolicy(
  base: SandboxPolicy,
  overrides: SandboxOverrides,
): SandboxPolicy {
  return {
    ...base,
    ...Object.fromEntries(
      editableFields.map((field) => [
        field,
        [...new Set([...base[field], ...overrides[field]])],
      ]),
    ),
  };
}

export function resolveMode(
  policy: SandboxPolicy,
  mode: SandboxMode | null,
): boolean {
  if (policy.switchableDefault === undefined) {
    return true;
  }
  return (mode ?? policy.switchableDefault) === 'on';
}
