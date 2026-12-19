import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  createWatcher,
  dependencyFingerprint,
  REMINDER,
} from '../extensions/nix-hash-reminder.ts';

function project(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), 'nix-hash-'));
  for (const [path, content] of Object.entries(files)) {
    writeFileSync(join(cwd, path), content);
  }
  return cwd;
}

describe('dependencyFingerprint', () => {
  it('changes when the lockfile changes and stays stable otherwise', async () => {
    const cwd = project({ 'package.json': '{}', 'pnpm-lock.yaml': 'a' });
    const before = await dependencyFingerprint(cwd);
    expect(await dependencyFingerprint(cwd)).toBe(before);
    writeFileSync(join(cwd, 'pnpm-lock.yaml'), 'b');
    expect(await dependencyFingerprint(cwd)).not.toBe(before);
  });

  it('changes when package.json changes', async () => {
    const cwd = project({ 'package.json': '{}', 'pnpm-lock.yaml': 'a' });
    const before = await dependencyFingerprint(cwd);
    writeFileSync(join(cwd, 'package.json'), '{"x":1}');
    expect(await dependencyFingerprint(cwd)).not.toBe(before);
  });

  it('treats missing files as empty instead of failing', async () => {
    const cwd = project({});
    expect(await dependencyFingerprint(cwd)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not confuse content moved between the two files', async () => {
    const left = project({ 'package.json': 'x', 'pnpm-lock.yaml': '' });
    const right = project({ 'package.json': '', 'pnpm-lock.yaml': 'x' });
    expect(await dependencyFingerprint(left)).not.toBe(
      await dependencyFingerprint(right),
    );
  });
});

describe('createWatcher', () => {
  it('reports nothing when dependencies did not change during the run', async () => {
    const cwd = project({ 'package.json': '{}', 'pnpm-lock.yaml': 'a' });
    const watcher = createWatcher();
    await watcher.start(cwd);
    expect(await watcher.settled(cwd)).toBeUndefined();
  });

  it('reports once when a dependency file changed during the run', async () => {
    const cwd = project({ 'package.json': '{}', 'pnpm-lock.yaml': 'a' });
    const watcher = createWatcher();
    await watcher.start(cwd);
    writeFileSync(join(cwd, 'package.json'), '{"dependencies":{}}');
    expect(await watcher.settled(cwd)).toBe(REMINDER);
    expect(await watcher.settled(cwd)).toBeUndefined();
  });

  it('reports nothing when no run was started', async () => {
    const cwd = project({ 'package.json': '{}' });
    expect(await createWatcher().settled(cwd)).toBeUndefined();
  });

  it('names the Nix file and the command that refreshes the hash', () => {
    expect(REMINDER).toContain('nix/package.nix');
    expect(REMINDER).toContain('nix build .#agent');
  });
});
