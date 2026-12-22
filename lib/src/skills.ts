import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { installSkills, resolveSource, searchSkills } from 'skills';
import type { SkillInfo, SkillSource } from 'skills';
import { hasErrorCode, isRecord } from './record.ts';

function asRecord(value: unknown) {
  return isRecord(value) ? value : undefined;
}

export const skillCommands = [
  'find',
  'add',
  'list',
  'remove',
  'update',
] as const;
export type SkillCommand = (typeof skillCommands)[number];

export function parseSkillCommand(input: string): {
  kind: SkillCommand;
  arg: string;
} {
  const text = input.trim();
  const head = text.split(/\s/u, 1)[0];
  const kind =
    head === 'ls'
      ? 'list'
      : head === 'rm'
        ? 'remove'
        : skillCommands.find((item) => item === head);
  return kind && head
    ? { kind, arg: text.slice(head.length).trim() }
    : { kind: 'find', arg: text };
}

const repoPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/iu;
const folderPattern = /^[a-z\d][a-z\d._-]*$/u;

export interface SkillReference {
  repo: string;
  skill?: string;
}

export function parseSkillSource(text: string): SkillReference {
  const input = text.trim();
  let repo: string;
  let skill: string | undefined;
  if (input.startsWith('https://')) {
    const url = new URL(input);
    const host = url.hostname;
    const directory = host === 'skills.sh' || host === 'www.skills.sh';
    const parts = url.pathname.replace(/\/$/u, '').split('/').slice(1);
    if (
      (!directory && host !== 'github.com') ||
      url.username ||
      url.password ||
      url.port ||
      parts.length < 2 ||
      parts.length > (directory ? 3 : 2)
    ) {
      throw sourceError();
    }
    const [owner, name, slug] = parts.map((part) => decodeURIComponent(part));
    if (directory && owner === 'p') {
      throw sourceError();
    }
    repo = `${owner}/${directory ? name : name?.replace(/\.git$/iu, '')}`;
    skill = slug;
  } else {
    const at = input.indexOf('@');
    repo = at < 0 ? input : input.slice(0, at);
    skill = at < 0 ? undefined : input.slice(at + 1);
  }
  if (
    !repoPattern.test(repo) ||
    /\/\.{1,2}$/u.test(repo) ||
    (skill !== undefined && (!skill.trim() || /[/@\p{Cc}]/u.test(skill)))
  ) {
    throw sourceError();
  }
  return {
    repo: repo.toLowerCase(),
    ...(skill === undefined ? null : { skill }),
  };
}

function sourceError() {
  return new Error(
    'Use owner/repo, owner/repo@skill, or a GitHub or skills.sh link.',
  );
}

function slug(name: string) {
  return name.toLowerCase().replaceAll(/[^a-z\d._]+/gu, '-');
}

export function matchSkill(
  items: ReadonlyArray<SkillInfo>,
  name: string,
): SkillInfo {
  const exact = items.find((item) => item.name === name);
  if (exact) {
    return exact;
  }
  const normalized = slug(name);
  const hits = items.filter(
    (item) =>
      slug(item.name) === normalized ||
      (item.path && basename(item.path) === name),
  );
  const [hit] = hits;
  if (hits.length !== 1 || !hit) {
    throw new Error(
      hits.length
        ? `Several skills match "${name}". Use an exact name.`
        : `No skill named "${name}".`,
    );
  }
  return hit;
}

export async function searchSkillCatalog(query: string, signal: AbortSignal) {
  const { skills } = await searchSkills(query, {
    limit: 20,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  return skills.map((hit) => {
    try {
      return { ...hit, reference: parseSkillSource(hit.source) };
    } catch {
      return { ...hit, reference: undefined };
    }
  });
}

export function fetchSkillSource(
  repo: string,
  cwd: string,
  signal: AbortSignal,
) {
  return resolveSource(`https://github.com/${parseSkillSource(repo).repo}`, {
    cwd,
    signal,
  });
}

export const projectSkillDirectory = '.agents/skills';

export interface StagedSkill {
  name: string;
  repo: string;
  skill: string;
  directory: string;
  description: string;
  markdown: string;
  /** Every file with its text, or a note when it cannot be shown. */
  files: Array<{ path: string; text: string } | { path: string; note: string }>;
  /** Identifies the reviewed contents, so a later change is caught. */
  digest: string;
}

interface SkillRecord {
  repo: string;
  skill: string;
  installedAt: string;
}

export interface ProjectSkill {
  name: string;
  record?: SkillRecord;
  state: 'managed' | 'local' | 'missing';
}

function skillFolder(name: string): string {
  if (!folderPattern.test(name)) {
    throw new Error(`Invalid skill folder name "${name}".`);
  }
  return name;
}

async function listFiles(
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

async function digestFiles(directory: string, files: ReadonlyArray<string>) {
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
    // The installer rejects a whole batch when two names share a folder, so
    // stage each skill apart and compare the folders it chose.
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

async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }
}

async function folder(path: string) {
  const stat = await entry(path);
  if (stat && !stat.isDirectory()) {
    throw new Error(`${path} must be a directory without symlinks.`);
  }
  return stat;
}

function locations(cwd: string) {
  const root = join(cwd, '.agents');
  return {
    root,
    skills: join(root, 'skills'),
    manifest: join(root, 'skills-sh.json'),
    lock: join(root, '.skills-sh-lock'),
  };
}

async function readManifest(path: string) {
  const records = new Map<string, SkillRecord>();
  const stat = await entry(path);
  if (!stat) {
    return records;
  }
  try {
    if (!stat.isFile()) {
      throw new Error('Expected a regular file.');
    }
    const json: unknown = JSON.parse(await readFile(path, 'utf8'));
    const manifest = asRecord(json);
    const skills = asRecord(manifest?.['skills']);
    if (manifest?.['version'] !== 1 || !skills) {
      throw new Error('Expected a version 1 manifest.');
    }
    for (const [name, value] of Object.entries(skills)) {
      skillFolder(name);
      const record = asRecord(value);
      const repo = record?.['repo'];
      const skill = record?.['skill'];
      const installedAt = record?.['installedAt'];
      if (
        typeof repo !== 'string' ||
        typeof skill !== 'string' ||
        typeof installedAt !== 'string'
      ) {
        throw new Error('Invalid install record.');
      }
      records.set(name, { repo, skill, installedAt });
    }
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${String(error)}`, { cause: error });
  }
  return records;
}

export async function listProjectSkills(
  cwd: string,
): Promise<Array<ProjectSkill>> {
  const { root, skills, manifest } = locations(cwd);
  await folder(root);
  const present = (await folder(skills))
    ? await readdir(skills, { withFileTypes: true })
    : [];
  const records = await readManifest(manifest);
  const items = new Map<string, ProjectSkill>();
  for (const [name, record] of records) {
    items.set(name, { name, record, state: 'missing' });
  }
  for (const item of present) {
    const record = records.get(item.name);
    const marker = item.isDirectory()
      ? await entry(join(skills, item.name, 'SKILL.md'))
      : undefined;
    if (record && marker?.isFile()) {
      items.set(item.name, {
        name: item.name,
        record,
        state: 'managed',
      });
    } else {
      items.set(item.name, { name: item.name, state: 'local' });
    }
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type SkillChange =
  | { kind: 'install'; staged: StagedSkill; previous?: ProjectSkill }
  | { kind: 'remove'; previous: ProjectSkill };

async function applyChange(cwd: string, change: SkillChange) {
  const { root, skills, manifest } = locations(cwd);
  const name = skillFolder(
    change.kind === 'install' ? change.staged.name : change.previous.name,
  );
  const previous = change.previous;
  const current = (await listProjectSkills(cwd)).find(
    (item) => item.name === name,
  );
  if (current?.state === 'local') {
    throw new Error(`${projectSkillDirectory}/${name} belongs to the project.`);
  }
  if (
    JSON.stringify(previous) !== JSON.stringify(current) ||
    (change.kind === 'remove' && !current?.record)
  ) {
    throw new Error(
      'The install record changed. Review the current state and try again.',
    );
  }

  const records = await readManifest(manifest);
  const target = join(skills, name);
  const work = await mkdtemp(join(root, '.skills-sh-write-'));
  const backup = join(work, 'previous');
  const prepared = join(work, 'new');
  const preparedManifest = join(work, 'manifest.json');
  let keepBackup = false;
  let backedUp = false;
  let published = false;
  try {
    if (change.kind === 'install') {
      await cp(change.staged.directory, prepared, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      // Tools can write to the staging directory while the user reviews it.
      const files = await listFiles(prepared);
      if ((await digestFiles(prepared, files)) !== change.staged.digest) {
        throw new Error('The staged files changed after review. Try again.');
      }
      records.set(name, {
        repo: change.staged.repo,
        skill: change.staged.skill,
        installedAt: new Date().toISOString(),
      });
    } else {
      records.delete(name);
    }
    await writeFile(
      preparedManifest,
      `${JSON.stringify({ version: 1, skills: Object.fromEntries([...records].sort(([a], [b]) => a.localeCompare(b))) }, null, 2)}\n`,
    );
    const existing = await entry(target);
    if (existing) {
      if (current?.state !== 'managed' || !existing.isDirectory()) {
        throw new Error(
          'The destination already exists. Review the current state and try again.',
        );
      }
      await rename(target, backup);
      backedUp = true;
      if (!(await entry(join(backup, 'SKILL.md')))?.isFile()) {
        throw new Error(
          'The skill changed during installation. Review it again.',
        );
      }
    }
    if (change.kind === 'install') {
      await rename(prepared, target);
      published = true;
    }
    await rename(preparedManifest, manifest);
  } catch (error) {
    try {
      if (published) {
        await rm(target, { recursive: true, force: true });
      }
      if (backedUp) {
        await rename(backup, target);
      }
    } catch (error_) {
      keepBackup = true;
      throw new Error(
        `${String(error)}. Recovery files are in ${work}: ${String(error_)}`,
        {
          cause: error_,
        },
      );
    }
    throw error;
  } finally {
    if (!keepBackup) {
      await rm(work, { recursive: true, force: true });
    }
  }
}

export async function changeProjectSkills(
  cwd: string,
  changes: ReadonlyArray<SkillChange>,
) {
  const { root, skills, lock } = locations(cwd);
  await folder(root);
  await mkdir(root, { recursive: true });
  try {
    await mkdir(lock);
  } catch (error) {
    if (asRecord(error)?.['code'] === 'EEXIST') {
      throw new Error(
        `Another skill operation owns ${lock}. If it stopped unexpectedly, remove the lock after checking for recovery files.`,
        { cause: error },
      );
    }
    throw error;
  }
  const changed: Array<string> = [];
  const failed: Array<{ name: string; reason: string }> = [];
  try {
    await folder(skills);
    await mkdir(skills, { recursive: true });
    for (const change of changes) {
      const name =
        change.kind === 'install' ? change.staged.name : change.previous.name;
      try {
        await applyChange(cwd, change);
        changed.push(name);
      } catch (error) {
        failed.push({
          name,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { changed, failed };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
