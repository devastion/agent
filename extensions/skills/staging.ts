import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { installSkills } from 'skills';
import type { SkillInfo, SkillSource } from 'skills';

const folderPattern = /^[a-z\d][a-z\d._-]*$/u;

export interface StagedSkill {
  name: string;
  repo: string;
  skill: string;
  directory: string;
  description: string;
  markdown: string;

  files: Array<{ path: string; text: string } | { path: string; note: string }>;

  digest: string;
}

export function skillFolder(name: string): string {
  if (!folderPattern.test(name)) {
    throw new Error(`Invalid skill folder name "${name}".`);
  }
  return name;
}

export async function listFiles(
  directory: string,
  prefix = '',
): Promise<Array<string>> {
  const entries = await readdir(directory, { withFileTypes: true });
  const result = await Promise.all(
    entries.map((entry) => {
      const path = prefix + entry.name;
      return entry.isDirectory()
        ? listFiles(join(directory, entry.name), path + '/')
        : [path];
    }),
  );
  return result.flat().sort();
}

export async function digestFiles(
  directory: string,
  files: ReadonlyArray<string>,
) {
  const hash = createHash('sha256');
  for (const file of files) {
    const path = join(directory, file);
    const stat = await lstat(path);
    if (!stat.isFile()) {
      throw new Error(`${file} must be a regular file.`);
    }
    const bytes = await readFile(path);
    hash.update(JSON.stringify([file, stat.mode & 0o777, bytes.length]));
    hash.update(bytes);
  }
  return hash.digest('hex');
}

const previewBytes = 64 * 1024;

async function previewFile(directory: string, path: string) {
  const bytes = await readFile(join(directory, path));
  if (bytes.length > previewBytes) {
    return { path, note: `Not shown: ${bytes.length} bytes` };
  }
  return isUtf8(bytes) && !bytes.includes(0)
    ? { path, text: bytes.toString() }
    : { path, note: `Not shown: binary, ${bytes.length} bytes` };
}

export async function stageProjectSkills(
  repo: string,
  source: SkillSource,
  selected: ReadonlyArray<SkillInfo>,
  signal: AbortSignal,
) {
  if (selected.length === 0) {
    throw new Error('Select at least one skill.');
  }
  const root = await mkdtemp(join(tmpdir(), 'agent-skills-'));
  const dispose = () => rm(root, { recursive: true, force: true });
  try {
    const installed: Array<
      Awaited<ReturnType<typeof installSkills>>['installed'][number]
    > = [];
    const failed: Array<string> = [];

    for (const [index, name] of [
      ...new Set(selected.map((item) => item.name)),
    ].entries()) {
      signal.throwIfAborted();
      const cwd = join(root, String(index));
      await mkdir(cwd);
      const result = await installSkills(source, {
        cwd,
        scope: 'project',
        agents: ['universal'],
        skills: [name],
        mode: 'copy',
        lockfile: false,
        gitignore: false,
        telemetry: false,
        audit: false,
        duplicates: 'error',
        symlinks: 'reject',
        signal,
      });
      installed.push(...result.installed);
      failed.push(
        ...result.failed.map(({ skill, message }) => `${skill}: ${message}`),
      );
    }
    const skills: Array<StagedSkill> = [];
    const destinations = new Map<string, number>();
    for (const target of installed) {
      const folder = basename(target.path);
      destinations.set(folder, (destinations.get(folder) ?? 0) + 1);
    }
    for (const target of installed) {
      signal.throwIfAborted();
      if ((destinations.get(basename(target.path)) ?? 0) > 1) {
        failed.push(
          `${target.skill}: destination collides with another selected skill.`,
        );
        continue;
      }
      try {
        const files = await listFiles(target.path);
        const digest = await digestFiles(target.path, files);
        skills.push({
          name: skillFolder(basename(target.path)),
          repo,
          skill: target.skill,
          directory: target.path,
          description:
            selected.find((item) => item.name === target.skill)?.description ??
            '',
          markdown: await readFile(join(target.path, 'SKILL.md'), 'utf8'),
          files: await Promise.all(
            files.map((file) => previewFile(target.path, file)),
          ),
          digest,
        });
      } catch (error) {
        failed.push(`${target.skill}: ${String(error)}`);
      }
    }
    signal.throwIfAborted();
    return { skills, failed, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
