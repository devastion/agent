import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { projectPath } from '../lib/project-path.ts';

export class FeatureFileError extends Error {
  constructor(options?: ErrorOptions) {
    super('.specify/feature.json is not valid JSON', options);
    this.name = 'FeatureFileError';
  }
}

export type Feature = {
  directory: string;
  spec: boolean;
  plan: boolean;
  tasks: { done: number; total: number } | undefined;
};

const STATUS_KEY = 'speckit';
const SECTION_KEY = 'speckit-feature';
const TASK_LINE = /^\s*- \[([ xX])\] /gm;

export function taskCounts(markdown: string): { done: number; total: number } {
  const marks = [...markdown.matchAll(TASK_LINE)].map((match) => match[1]);
  return {
    done: marks.filter((mark) => mark !== ' ').length,
    total: marks.length,
  };
}

export async function readFeature(cwd: string): Promise<Feature | undefined> {
  const directory = await featureDirectory(cwd);
  if (directory === undefined) {
    return undefined;
  }
  const spec = await exists(join(cwd, directory, 'spec.md'));
  const plan = await exists(join(cwd, directory, 'plan.md'));
  const tasks = await readTasks(join(cwd, directory, 'tasks.md'));
  return { directory, spec, plan, tasks };
}

export function statusText(feature: Feature): string {
  const name = feature.directory.split('/').at(-1) ?? feature.directory;
  const parts = [
    `speckit ${name}`,
    `spec ${mark(feature.spec)}`,
    `plan ${mark(feature.plan)}`,
  ];
  if (feature.tasks !== undefined) {
    parts.push(`tasks ${feature.tasks.done}/${feature.tasks.total}`);
  }
  return parts.join(' · ');
}

export function featureSection(feature: Feature): string {
  const lines = [`Current Spec Kit feature directory: ${feature.directory}`];
  if (feature.spec) {
    lines.push(`Spec: ${feature.directory}/spec.md`);
  }
  if (feature.plan) {
    lines.push(`Plan: ${feature.directory}/plan.md`);
  }
  if (feature.tasks !== undefined) {
    lines.push(`Tasks: ${feature.directory}/tasks.md`);
  }
  return lines.join('\n');
}

export default function speckitStatus(pi: ExtensionAPI): void {
  pi.on('session_start', (_event, ctx) => refresh(ctx));
  pi.on('agent_settled', (_event, ctx) => refresh(ctx));
  pi.on('before_agent_start', async (event, ctx) => {
    const feature = await readFeatureReporting(ctx);
    if (feature !== undefined) {
      event.systemPromptOptions.sections[SECTION_KEY] = featureSection(feature);
    }
  });
}

type Context = {
  cwd: string;
  ui: {
    setStatus: (key: string, text: string | undefined) => void;
    notify: (message: string, type: 'error') => void;
  };
};

async function refresh(ctx: Context): Promise<void> {
  const feature = await readFeatureReporting(ctx);
  ctx.ui.setStatus(
    STATUS_KEY,
    feature === undefined ? undefined : statusText(feature),
  );
}

async function readFeatureReporting(
  ctx: Context,
): Promise<Feature | undefined> {
  try {
    return await readFeature(ctx.cwd);
  } catch (error) {
    if (!(error instanceof FeatureFileError)) {
      throw error;
    }
    ctx.ui.notify(`speckit-status: ${error.message}`, 'error');
    return undefined;
  }
}

async function featureDirectory(cwd: string): Promise<string | undefined> {
  const text = await readOrUndefined(join(cwd, '.specify', 'feature.json'));
  const directory = text === undefined ? undefined : featureField(text);
  return directory === undefined ? undefined : projectPath(cwd, directory);
}

function featureField(text: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new FeatureFileError({ cause: error });
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('feature_directory' in value) ||
    typeof value.feature_directory !== 'string'
  ) {
    return undefined;
  }
  return value.feature_directory;
}

async function readTasks(
  path: string,
): Promise<{ done: number; total: number } | undefined> {
  const text = await readOrUndefined(path);
  return text === undefined ? undefined : taskCounts(text);
}

async function exists(path: string): Promise<boolean> {
  return (await readOrUndefined(path)) !== undefined;
}

async function readOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

function mark(present: boolean): string {
  return present ? '✓' : '–';
}
