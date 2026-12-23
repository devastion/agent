import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, vi } from 'vite-plus/test';
import type { SandboxPolicy } from '../../extensions/sandbox/policy.ts';
import { createSandbox } from '../../extensions/sandbox/runtime.ts';
import { policyFixture } from './fixture.ts';

export const native = test.skipIf(process.platform !== 'darwin');
export const worker = join(
  import.meta.dirname,
  '../../dist/sandbox-worker.mjs',
);
// Each network profile costs a blocking probe, so tests ask for it when needed.
const offlinePolicy = { ...policyFixture, network: 'deny' };

export async function workspace() {
  const parent = await realpath(
    await mkdtemp(join(tmpdir(), 'agent-seatbelt-test-')),
  );
  const cwd = join(parent, 'workspace');
  const outside = join(parent, 'outside.txt');
  const shared = join(parent, 'shared.txt');
  const policyPath = join(parent, 'policy.json');
  const protectedPath = join(cwd, 'restricted.txt');
  const agentDir = join(parent, 'profile');
  await mkdir(cwd);
  await writeFile(outside, 'outside');
  await writeFile(shared, 'read-only dependency');
  await writeFile(protectedPath, 'private');
  await writeFile(join(cwd, '.env'), 'private');
  await symlink(outside, join(cwd, 'outside-link'));
  await symlink(protectedPath, join(cwd, 'restricted-link'));
  await symlink(join(cwd, '.env'), join(cwd, 'dotenv-link'));
  await writeFile(
    policyPath,
    JSON.stringify({
      ...offlinePolicy,
      deniedPaths: [protectedPath],
      extraReadPaths: [shared],
    }),
  );
  return {
    cwd,
    outside,
    shared,
    policyPath,
    protectedPath,
    agentDir,
    [Symbol.asyncDispose]: () => rm(parent, { recursive: true, force: true }),
  };
}

export async function sandboxShell(
  fixture: Awaited<ReturnType<typeof workspace>>,
  policy: Partial<SandboxPolicy> = {},
  cwd = fixture.cwd,
) {
  await writeFile(
    fixture.policyPath,
    JSON.stringify({ ...offlinePolicy, ...policy }),
  );
  const sandbox = await createSandbox(
    fixture.policyPath,
    cwd,
    worker,
    fixture.agentDir,
  );
  return async (command: string, network = false) => {
    const chunks: Array<Buffer> = [];
    const approver = { hasUI: false, ui: { confirm: vi.fn() } };
    const result = await sandbox.shell(approver, network).exec(command, cwd, {
      onData: (data) => chunks.push(data),
    });
    return { ...result, output: Buffer.concat(chunks).toString('utf8') };
  };
}
