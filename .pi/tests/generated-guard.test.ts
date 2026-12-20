import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { blockReason } from '../extensions/generated-guard.ts';

const cwd = '/work/agent';

describe('blockReason', () => {
  it.each([
    ['dist/cli.mjs', 'dist/'],
    ['node_modules/vite-plus/index.js', 'node_modules/'],
    ['pnpm-lock.yaml', 'pnpm-lock.yaml'],
    ['flake.lock', 'flake.lock'],
    ['.specify/integration.json', 'Spec Kit owns'],
    ['.specify/scripts/bash/common.sh', 'Spec Kit owns'],
    ['.pi/prompts/speckit.plan.md', 'Spec Kit owns'],
    ['.specify/templates/nested/plan-template.md', 'Spec Kit owns'],
    ['.specify/workflows/workflow-registry.json', 'Spec Kit owns'],
    ['.specify/workflows/other/workflow.yml', 'Spec Kit owns'],
    ['.specify/extensions/git/config-template.yml', 'Spec Kit owns'],
  ])('blocks edits to %s', (path, fix) => {
    const reason = blockReason(cwd, 'edit', { path });
    expect(reason).toContain(path.replace(/^@/, ''));
    expect(reason).toContain(fix);
  });

  it('blocks write calls as well as edit calls', () => {
    expect(blockReason(cwd, 'write', { path: 'dist/cli.mjs' })).toContain(
      'dist/',
    );
  });

  it('allows Spec Kit files that commands write by design', () => {
    for (const path of [
      '.specify/memory/constitution.md',
      '.specify/feature.json',
      '.specify/extensions.yml',
      '.specify/extensions/git/git-config.yml',
      '.specify/templates/plan-template.md',
      '.specify/templates/constitution-template.md',
      '.specify/workflows/speckit/workflow.yml',
      '.pi/prompts/notes.md',
    ]) {
      expect(blockReason(cwd, 'edit', { path }), path).toBeUndefined();
    }
  });

  it('allows project source, including paths written with an @ prefix', () => {
    expect(blockReason(cwd, 'edit', { path: 'cli.ts' })).toBeUndefined();
    expect(
      blockReason(cwd, 'write', { path: '@tests/new.test.ts' }),
    ).toBeUndefined();
  });

  it('ignores paths outside the project, including home-relative ones', () => {
    expect(
      blockReason(cwd, 'edit', { path: '/work/other/dist/x.js' }),
    ).toBeUndefined();
    expect(
      blockReason(cwd, 'edit', { path: join(homedir(), 'dist', 'x.js') }),
    ).toBeUndefined();
    expect(
      blockReason(cwd, 'edit', { path: '../agent-copy/dist/x.js' }),
    ).toBeUndefined();
  });

  it('resolves absolute paths inside the project', () => {
    expect(blockReason(cwd, 'edit', { path: `${cwd}/dist/cli.mjs` })).toContain(
      'dist/cli.mjs',
    );
  });

  it('ignores other tools and missing path inputs', () => {
    expect(
      blockReason(cwd, 'bash', { command: 'rm -rf dist' }),
    ).toBeUndefined();
    expect(blockReason(cwd, 'edit', { path: 42 })).toBeUndefined();
  });
});
