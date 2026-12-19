import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export const DEPENDENCY_FILES = ['package.json', 'pnpm-lock.yaml'];

export const REMINDER =
  'nix-hash-reminder: package.json or pnpm-lock.yaml changed. Update the pnpmDeps hash in nix/package.nix: run `nix build .#agent`, then copy the "got:" hash from the error into `hash`.';

export async function dependencyFingerprint(cwd: string): Promise<string> {
  const hash = createHash('sha256');
  for (const file of DEPENDENCY_FILES) {
    hash.update(file);
    hash.update('\0');
    hash.update(await readOrEmpty(join(cwd, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function createWatcher(): {
  start: (cwd: string) => Promise<void>;
  settled: (cwd: string) => Promise<string | undefined>;
} {
  let baseline: string | undefined;

  return {
    async start(cwd) {
      baseline = await dependencyFingerprint(cwd);
    },
    async settled(cwd) {
      const current = await dependencyFingerprint(cwd);
      const changed = baseline !== undefined && current !== baseline;
      baseline = current;
      return changed ? REMINDER : undefined;
    },
  };
}

export default function nixHashReminder(pi: ExtensionAPI): void {
  const watcher = createWatcher();
  pi.on('session_start', (_event, ctx) => watcher.start(ctx.cwd));
  pi.on('agent_settled', async (_event, ctx) => {
    const message = await watcher.settled(ctx.cwd);
    if (message !== undefined) {
      ctx.ui.notify(message, 'warning');
    }
  });
}

async function readOrEmpty(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return '';
    }
    throw error;
  }
}
