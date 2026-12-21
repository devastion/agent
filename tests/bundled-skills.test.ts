import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { loadSkills, loadSkillsFromDir } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import { bundledSkills } from '../extensions/bundled-skills.ts';
import groups from '../skills/groups.json' with { type: 'json' };
import { localAgent } from './harness/agent-cli.ts';

const dir = join(import.meta.dirname, '../dist/skills');

test('discovers source skills and only defers to actual skills on reload', () => {
  const commands: Array<{ name: string; source: string }> = [];
  let discover: (() => { skillPaths: Array<string> }) | undefined;
  const api: object = {
    getCommands: () => commands,
    on(event: string, handler: () => { skillPaths: Array<string> }) {
      if (event === 'resources_discover') {
        discover = handler;
      }
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only resource discovery and command lookup are needed.
  bundledSkills(api as ExtensionAPI, new Set(['testing']));
  if (!discover) {
    throw new Error('Missing resource discovery handler');
  }
  const { skillPaths } = discover();
  const { skills, diagnostics } = loadSkills({
    cwd: import.meta.dirname,
    agentDir: import.meta.dirname,
    includeDefaults: false,
    skillPaths,
  });
  expect(diagnostics).toEqual([]);
  expect(skills.map((skill) => skill.name)).toEqual(['testing']);

  const name = 'skill:testing';
  commands.push({ name, source: 'prompt' }, { name, source: 'extension' });
  expect(discover().skillPaths).toEqual(skillPaths);
  commands.push({ name, source: 'skill' });
  expect(discover().skillPaths).toEqual([]);
});

test('ships the catalog and its supporting files intact', async () => {
  const { skills, diagnostics } = loadSkillsFromDir({ dir, source: 'bundled' });
  expect(diagnostics).toEqual([]);
  const names = Object.values(groups).flat();
  expect(skills.map((skill) => skill.name).sort()).toEqual(names.toSorted());
  expect(new Set(names).size).toBe(names.length);
  for (const name of names) {
    const source = join(import.meta.dirname, '../skills', name);
    for (const file of await readdir(source, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (file.isFile()) {
        const path = join(file.parentPath, file.name);
        expect(await readFile(join(dir, name, relative(source, path)))).toEqual(
          await readFile(path),
        );
      }
    }
  }
});

test.each([
  'technical-writing/assets/decision.md',
  'agent-evaluation/scripts/compare.mjs',
  'testing/references/test-doubles.md',
])('ships the required skill resource %s', async (file) => {
  expect((await readFile(join(dir, file), 'utf8')).trim()).not.toBe('');
});

test('only advertises selected skills and honors project overrides and --no-skills', async () => {
  let messages = '';
  await using agent = await localAgent((request) => {
    messages = JSON.stringify(request);
    return undefined;
  });
  const project = join(agent.cwd, '.agents/skills/skill-authoring');
  await mkdir(project, { recursive: true });
  await writeFile(
    join(project, 'SKILL.md'),
    '---\nname: skill-authoring\ndescription: Local authoring fixture\n---\nProject copy.\n',
  );
  const env = {
    AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
      skills: {
        enable: false,
        groups: ['agent-engineering'],
        include: ['testing'],
        exclude: ['agent-evaluation'],
      },
    }),
  };
  await agent.run([], env);
  expect(messages).toContain('Local authoring fixture');
  expect(messages).not.toContain('dist/skills/skill-authoring/');
  expect(messages).toContain('dist/skills/agent-orchestration/SKILL.md');
  expect(messages).toContain('dist/skills/testing/SKILL.md');
  expect(messages).not.toContain('dist/skills/agent-evaluation/');
  expect(messages).not.toContain('dist/skills/debugging/');
  await agent.run(['--no-skills'], env);
  expect(messages).not.toContain('dist/skills/');
  await agent.run([], { AGENT_BUNDLED_EXTENSIONS: '{}' });
  expect(messages).not.toContain('dist/skills/');
}, 30_000);

test('compares paired evaluation cases and rejects mismatched IDs', async () => {
  await using agent = await localAgent();
  const baseline = join(dir, 'agent-evaluation/assets/results.json');
  const candidate = join(agent.cwd, 'candidate.json');
  const compare = () =>
    execFileSync(
      process.execPath,
      [join(dir, 'agent-evaluation/scripts/compare.mjs'), baseline, candidate],
      { encoding: 'utf8', stdio: 'pipe' },
    );
  await writeFile(
    candidate,
    JSON.stringify({
      'cancel-before-write/1': false,
      'cancel-after-write/1': true,
      'no-tools-needed/1': true,
    }),
  );
  expect(JSON.parse(compare())).toEqual({
    cases: 3,
    baselinePasses: 2,
    candidatePasses: 2,
    regressions: ['cancel-before-write/1'],
    improvements: ['cancel-after-write/1'],
  });
  await writeFile(candidate, '{"other":true}');
  expect(compare).toThrow('Case IDs differ');
});
