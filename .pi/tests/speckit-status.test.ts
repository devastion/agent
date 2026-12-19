import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  FeatureFileError,
  featureSection,
  readFeature,
  statusText,
  taskCounts,
} from '../extensions/speckit-status.ts';

function project(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), 'speckit-status-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  return cwd;
}

const feature = (directory: string) =>
  JSON.stringify({ feature_directory: directory });

describe('taskCounts', () => {
  it('counts checked and unchecked task lines', () => {
    const markdown = [
      '## Phase 1',
      '- [x] T001 Setup',
      '- [X] T002 Config',
      '  - [ ] T003 nested',
      '- [ ] T004 Later',
      'not a task [x]',
    ].join('\n');
    expect(taskCounts(markdown)).toEqual({ done: 2, total: 4 });
  });

  it('returns zero for text without tasks', () => {
    expect(taskCounts('# Tasks\n')).toEqual({ done: 0, total: 0 });
  });
});

describe('readFeature', () => {
  it('returns undefined when no feature is set', async () => {
    expect(await readFeature(project({}))).toBeUndefined();
  });

  it('rejects feature.json that is not valid JSON with a named error', async () => {
    await expect(
      readFeature(project({ '.specify/feature.json': '{oops' })),
    ).rejects.toBeInstanceOf(FeatureFileError);
  });

  it('returns undefined when feature.json lacks the key', async () => {
    expect(
      await readFeature(project({ '.specify/feature.json': '{"x":1}' })),
    ).toBeUndefined();
  });

  it('ignores a feature directory outside the project', async () => {
    const cwd = project({
      '.specify/feature.json': feature('../elsewhere/specs/001-x'),
    });
    expect(await readFeature(cwd)).toBeUndefined();
  });

  it('reads artifacts and task progress from the feature directory', async () => {
    const cwd = project({
      '.specify/feature.json': feature('specs/003-user-auth'),
      'specs/003-user-auth/spec.md': '# Spec',
      'specs/003-user-auth/plan.md': '# Plan',
      'specs/003-user-auth/tasks.md': '- [x] T001\n- [ ] T002\n',
    });
    expect(await readFeature(cwd)).toEqual({
      directory: 'specs/003-user-auth',
      spec: true,
      plan: true,
      tasks: { done: 1, total: 2 },
    });
  });

  it('reports missing artifacts without tasks', async () => {
    const cwd = project({
      '.specify/feature.json': feature('specs/001-x'),
      'specs/001-x/spec.md': '# Spec',
    });
    expect(await readFeature(cwd)).toEqual({
      directory: 'specs/001-x',
      spec: true,
      plan: false,
      tasks: undefined,
    });
  });
});

describe('statusText and featureSection', () => {
  it('summarizes the feature on one footer line', () => {
    expect(
      statusText({
        directory: 'specs/003-user-auth',
        spec: true,
        plan: false,
        tasks: { done: 4, total: 10 },
      }),
    ).toBe('speckit 003-user-auth · spec ✓ · plan – · tasks 4/10');
  });

  it('lists only the artifacts that exist for the agent', () => {
    expect(
      featureSection({
        directory: 'specs/001-x',
        spec: true,
        plan: false,
        tasks: undefined,
      }),
    ).toBe(
      'Current Spec Kit feature directory: specs/001-x\nSpec: specs/001-x/spec.md',
    );
  });
});
