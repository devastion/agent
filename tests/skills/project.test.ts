import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  changeProjectSkills,
  listProjectSkills,
  stageProjectSkills,
} from '../../extensions/skills/project.ts';
import {
  matchSkill,
  parseSkillCommand,
  parseSkillSource,
} from '../../extensions/skills/source.ts';
import { resolveSource } from 'skills';
import { afterEach, expect, test, vi } from 'vite-plus/test';

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<{ rename: typeof rename }>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const paths = new Set<string>();

async function temporary() {
  const path = await mkdtemp(join(tmpdir(), 'agent-skills-test-'));
  paths.add(path);
  return path;
}

afterEach(async () => {
  vi.mocked(rename).mockReset();
  await Promise.all(
    [...paths].map((path) => rm(path, { recursive: true, force: true })),
  );
  paths.clear();
});

async function fixture(markdown = '# Original instructions') {
  const root = await temporary();
  const skill = join(root, 'sample');
  await mkdir(join(skill, 'references'), { recursive: true });
  await writeFile(
    join(skill, 'SKILL.md'),
    `---\nname: sample\ndescription: A sample skill\n---\n${markdown}\n`,
  );
  await writeFile(join(skill, 'references', 'guide.txt'), 'Reference text');
  const source = await resolveSource(root);
  try {
    const stage = await stageProjectSkills(
      'owner/repo',
      source,
      [matchSkill(source.skills, 'sample')],
      new AbortController().signal,
    );
    paths.add(
      stage.skills[0]?.directory
        ? join(stage.skills[0].directory, '../../..')
        : root,
    );
    return { stage, skill };
  } finally {
    await source.dispose();
  }
}

test('supports the old commands and direct source forms', () => {
  expect(parseSkillCommand(' ls ')).toEqual({ kind: 'list', arg: '' });
  expect(parseSkillCommand('rm develop')).toEqual({
    kind: 'remove',
    arg: 'develop',
  });
  expect(parseSkillCommand('typescript    test')).toEqual({
    kind: 'find',
    arg: 'typescript    test',
  });
  expect(parseSkillSource('Org/repo@Sample Skill')).toEqual({
    repo: 'org/repo',
    skill: 'Sample Skill',
  });
  expect(
    parseSkillSource('https://skills.sh/org/repo/sample?ref=home'),
  ).toEqual({ repo: 'org/repo', skill: 'sample' });
  expect(parseSkillSource('https://github.com/org/repo.git')).toEqual({
    repo: 'org/repo',
  });
  for (const invalid of [
    '../foo',
    'org/..',
    'https://other.invalid/org/repo',
    'https://skills.sh/p/abc',
    'org/repo@../test',
  ]) {
    expect(() => parseSkillSource(invalid)).toThrow();
  }
});

test('publishes the same bytes reviewed and removes only managed entries', async () => {
  const cwd = await temporary();
  const { stage, skill } = await fixture();
  const [staged] = stage.skills;
  if (!staged) {
    throw new Error(stage.failed.join('\n') || 'No skill was staged.');
  }
  expect(staged.files.map(({ path }) => path)).toEqual([
    'SKILL.md',
    'references/guide.txt',
  ]);
  await writeFile(join(skill, 'SKILL.md'), 'Changed upstream');
  expect(await changeProjectSkills(cwd, [{ kind: 'install', staged }])).toEqual(
    { changed: ['sample'], failed: [] },
  );
  const destination = join(cwd, '.agents', 'skills', 'sample');
  expect(await readFile(join(destination, 'SKILL.md'), 'utf8')).toBe(
    staged.markdown,
  );
  expect(
    await readFile(join(destination, 'references', 'guide.txt'), 'utf8'),
  ).toBe('Reference text');

  await mkdir(join(cwd, '.agents', 'skills', 'local'));
  const [local, managed] = await listProjectSkills(cwd);
  if (!local || !managed) {
    throw new Error('Expected local and managed entries.');
  }
  expect(local.state).toBe('local');
  expect(managed.state).toBe('managed');
  expect(
    (await changeProjectSkills(cwd, [{ kind: 'remove', previous: local }]))
      .failed,
  ).toHaveLength(1);
  expect(
    (await changeProjectSkills(cwd, [{ kind: 'remove', previous: managed }]))
      .changed,
  ).toEqual(['sample']);
  expect(await readdir(join(cwd, '.agents', 'skills'))).toEqual(['local']);
  await stage.dispose();
  await expect(
    readFile(join(staged.directory, 'SKILL.md')),
  ).rejects.toHaveProperty('code', 'ENOENT');
});

test('preserves local conflicts and rolls back an unsuccessful manifest write', async () => {
  const cwd = await temporary();
  const { stage } = await fixture();
  const { stage: update } = await fixture('# Updated instructions');
  const [staged] = stage.skills;
  const [replacement] = update.skills;
  if (!staged || !replacement) {
    throw new Error('Expected original and updated content.');
  }
  const install = { kind: 'install', staged } as const;
  const directory = join(cwd, '.agents', 'skills', 'sample');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'SKILL.md'), 'Project skill');
  expect((await changeProjectSkills(cwd, [install])).failed).toHaveLength(1);
  expect(await readFile(join(directory, 'SKILL.md'), 'utf8')).toBe(
    'Project skill',
  );
  await rm(directory, { recursive: true });
  expect((await changeProjectSkills(cwd, [install])).changed).toEqual([
    'sample',
  ]);
  const [previous] = await listProjectSkills(cwd);
  if (!previous) {
    throw new Error('Expected an install record.');
  }
  const manifest = join(cwd, '.agents', 'skills-sh.json');
  const originalRecord = await readFile(manifest, 'utf8');
  const fs = await vi.importActual<{ rename: typeof rename }>(
    'node:fs/promises',
  );
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === manifest) {
      throw new Error('Could not write the manifest.');
    }
    await fs.rename(from, to);
  });
  const failed = await changeProjectSkills(cwd, [
    { kind: 'install', staged: replacement, previous },
  ]);
  expect(failed.failed[0]?.reason).toContain('Could not write the manifest.');
  expect(await readFile(manifest, 'utf8')).toBe(originalRecord);
  expect(await readFile(join(directory, 'SKILL.md'), 'utf8')).toBe(
    staged.markdown,
  );
  expect(await readdir(join(cwd, '.agents'))).toEqual([
    'skills',
    'skills-sh.json',
  ]);
});

test('rejects both names when the installer maps them to the same folder', async () => {
  const root = await temporary();
  for (const name of ['code review', 'code-review', 'other']) {
    const dir = join(root, name);
    await mkdir(dir);
    await writeFile(
      join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Sample skill\n---\n${name}\n`,
    );
  }
  const source = await resolveSource(root);
  try {
    const stage = await stageProjectSkills(
      'owner/repo',
      source,
      source.skills,
      new AbortController().signal,
    );
    try {
      expect(stage.skills.map((skill) => skill.name)).toEqual(['other']);
      expect(stage.failed).toHaveLength(2);
    } finally {
      await stage.dispose();
    }
  } finally {
    await source.dispose();
  }
});

test('rejects symlinks in a fetched skill during staging', async () => {
  const { skill } = await fixture();
  await symlink('SKILL.md', join(skill, 'shortcut.md'));
  const source = await resolveSource(skill);
  try {
    await expect(
      stageProjectSkills(
        'owner/repo',
        source,
        source.skills,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/symlink/iu);
  } finally {
    await source.dispose();
  }
});

test('never replaces or deletes a local directory with a stale install record', async () => {
  const cwd = await temporary();
  const { stage } = await fixture();
  const [staged] = stage.skills;
  if (!staged) {
    throw new Error('Missing fixture');
  }
  await changeProjectSkills(cwd, [{ kind: 'install', staged }]);
  const path = join(cwd, '.agents', 'skills', staged.name);
  await rm(path, { recursive: true });
  const [previous] = await listProjectSkills(cwd);
  if (previous?.state !== 'missing') {
    throw new Error('Expected a missing skill');
  }
  await mkdir(path);
  const local = join(path, 'notes.txt');
  await writeFile(local, 'local');
  expect(await listProjectSkills(cwd)).toEqual([
    { name: staged.name, state: 'local' },
  ]);
  const results = await changeProjectSkills(cwd, [
    { kind: 'remove', previous },
    { kind: 'install', staged, previous },
  ]);
  expect(results.changed).toEqual([]);
  expect(results.failed).toHaveLength(2);
  expect(await readFile(local, 'utf8')).toBe('local');
});
