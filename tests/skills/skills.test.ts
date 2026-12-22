import type {
  changeProjectSkills,
  fetchSkillSource,
  listProjectSkills,
  searchSkillCatalog,
  stageProjectSkills,
} from '../../extensions/skills/project.ts';
import type { OverlayHost, OverlayView } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  RegisteredCommand,
} from '@earendil-works/pi-coding-agent';
import { isFocusable } from '@earendil-works/pi-tui';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import skills from '../../extensions/skills/index.ts';
import {
  createTui,
  keys,
  plain,
  problems,
  theme,
} from '../../lib/tests/ui/harness.ts';

const mock = vi.hoisted(() => ({
  changeProjectSkills: vi.fn<typeof changeProjectSkills>(),
  fetchSkillSource: vi.fn<typeof fetchSkillSource>(),
  listProjectSkills: vi.fn<typeof listProjectSkills>(),
  searchSkillCatalog: vi.fn<typeof searchSkillCatalog>(),
  stageProjectSkills: vi.fn<typeof stageProjectSkills>(),
}));

vi.mock('@devastion/lib', async (original) => ({
  ...(await original<object>()),
  isTrustedWorkspace: () => true,
}));
vi.mock('../../extensions/skills/project.ts', async (original) => ({
  ...(await original<object>()),
  ...mock,
}));

const enter = '\r';
const tab = '\t';
const down = '\u001b[B';
const escape = '\u001b';
const name = 'second-result';
const repo = 'example/skills';
const hit = {
  source: `${repo}@${name}`,
  name,
  reference: { repo, skill: name },
  match: 'exact' as const,
  installs: 1200,
};
const staged = {
  directory: '/tmp/agent-skill-staged',
  digest: '',
  name,
  skill: name,
  repo,
  description: 'Sample description',
  markdown: '# Exact instructions\n\u001b]0;remote title\u0007Continue here.',
  files: [
    { path: 'SKILL.md', text: '' },
    { path: 'references/example.txt', text: 'Example' },
  ],
};

function harness(args = '', width = 80, rows = 30) {
  let command: Pick<RegisteredCommand, 'handler'> | undefined;
  let component: OverlayView | undefined;
  const reload = vi.fn();
  const custom: OverlayHost['ui']['custom'] = (factory) =>
    new Promise((resolve, reject) => {
      void Promise.resolve(
        factory(createTui(rows), theme, keys, (value) => {
          const current = component;
          component = undefined;
          resolve(value);
          current?.dispose?.();
        }),
      ).then((view) => {
        component = view;
        if (isFocusable(view)) {
          view.focused = true;
        }
      }, reject);
    });
  const api: object = {
    on: vi.fn(),
    registerCommand(name: string, value: Pick<RegisteredCommand, 'handler'>) {
      expect(name).toBe('skill');
      command = value;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply the extension's command registration hook.
  skills(api as ExtensionAPI);
  if (!command) {
    throw new Error('Missing /skill registration.');
  }
  const context: object = {
    cwd: '/tmp/agent-skill-project',
    mode: 'tui' as const,
    hasUI: true,
    isIdle: () => true,
    ui: { custom, notify: vi.fn() },
    reload,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Supply the context fields used by /skill.
  const done = command.handler(args, context as ExtensionCommandContext);
  function screen() {
    const lines = component?.render(width) ?? [];
    expect(problems(lines, width)).toEqual([]);
    expect(lines.length).toBeLessThanOrEqual(
      Math.max(1, Math.floor(rows * 0.85)),
    );
    return plain(lines).join('\n');
  }
  return {
    done,
    reload,
    screen,
    ready: (text: string) => vi.waitFor(() => expect(screen()).toContain(text)),
    press(...keys: Array<string>) {
      for (const data of keys) {
        expect(component).toBeDefined();
        component?.handleInput?.(data);
      }
    },
  };
}

function fixtures() {
  const closeStage = vi.fn(async () => {});
  const closeSource = vi.fn(async () => {});
  mock.searchSkillCatalog.mockResolvedValue([
    { ...hit, name: 'first-result' },
    hit,
  ]);
  mock.listProjectSkills.mockResolvedValue([]);
  mock.fetchSkillSource.mockResolvedValue({
    source: { type: 'github', input: repo, url: `https://github.com/${repo}` },
    skills: [{ name, description: staged.description }],
    dispose: closeSource,
  });
  mock.stageProjectSkills.mockResolvedValue({
    skills: [staged],
    failed: [],
    dispose: closeStage,
  });
  mock.changeProjectSkills.mockResolvedValue({ changed: [name], failed: [] });
  return { closeStage, closeSource };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test.each([40, 80, 120])(
  'preserves search selection after preview at %i columns',
  async (width) => {
    const { closeStage } = fixtures();
    const app = harness('find example', width);
    await app.ready('first-result');
    app.press(down);
    const results = app.screen();
    app.press(enter);
    await app.ready('Exact instructions');
    expect(app.screen()).not.toContain('remote title');
    app.press(escape);
    expect(app.screen()).toBe(results);
    await vi.waitFor(() => expect(closeStage).toHaveBeenCalledOnce());
    expect(mock.changeProjectSkills).not.toHaveBeenCalled();
    app.press(escape, escape);
    await app.done;
  },
);

test('requires explicit approval and reloads after the write', async () => {
  fixtures();
  const app = harness(`add ${repo}@${name}`, 80, 10);
  await app.ready('Review skill contents');
  app.press(tab, enter);
  await app.ready('Confirm install');
  app.press(enter);
  expect(mock.changeProjectSkills).not.toHaveBeenCalled();
  app.press(enter, tab, enter);
  expect(mock.changeProjectSkills).not.toHaveBeenCalled();
  await app.ready('Confirm install');
  app.press(enter);
  await app.ready('Installed second-result');
  app.press(tab, enter);
  await app.done;
  expect(mock.changeProjectSkills).toHaveBeenCalledWith(
    '/tmp/agent-skill-project',
    [{ kind: 'install', staged }],
  );
  expect(app.reload).toHaveBeenCalledOnce();
});

test('discards a late search and can retry a failed search', async () => {
  fixtures();
  const late =
    Promise.withResolvers<Awaited<ReturnType<typeof searchSkillCatalog>>>();
  mock.searchSkillCatalog
    .mockReturnValueOnce(late.promise)
    .mockRejectedValueOnce(new Error('Network failed'));
  const app = harness('find example');
  await app.ready('Searching for');
  const signal = mock.searchSkillCatalog.mock.calls[0]?.[1];
  app.press(escape, enter);
  late.resolve([{ ...hit, name: 'late result' }]);
  await app.ready('Network failed');
  expect(signal?.aborted).toBe(true);
  expect(app.screen()).not.toContain('late result');
  app.press(tab, enter);
  await app.ready('first-result');
  app.press(escape, escape);
  await app.done;
});

test('selects one skill from a repository and cancels before writing', async () => {
  const { closeStage, closeSource } = fixtures();
  mock.fetchSkillSource.mockResolvedValue({
    source: { type: 'github', input: repo, url: `https://github.com/${repo}` },
    skills: [
      { name: 'first-choice', description: 'First description' },
      { name, description: staged.description },
    ],
    dispose: closeSource,
  });
  const app = harness(`add ${repo}`, 40);
  await app.ready('first-choice');
  app.press(down, ' ', tab, tab, tab, enter);
  await app.ready('Review skill contents');
  expect(mock.stageProjectSkills.mock.calls[0]?.[2]).toEqual([
    { name, description: staged.description },
  ]);
  app.press(escape, escape, escape);
  await app.done;
  await vi.waitFor(() => {
    expect(closeStage).toHaveBeenCalledOnce();
    expect(closeSource).toHaveBeenCalledOnce();
  });
  expect(mock.changeProjectSkills).not.toHaveBeenCalled();
});

test('a renamed upstream skill cannot replace a different managed copy during bulk update', async () => {
  fixtures();
  const otherRepo = 'example/other';
  mock.listProjectSkills.mockResolvedValue([
    {
      name: 'first',
      state: 'managed',
      record: { repo: otherRepo, skill: 'first', installedAt: '2026-01-01' },
    },
    {
      name,
      state: 'managed',
      record: { repo, skill: name, installedAt: '2026-01-01' },
    },
  ]);
  mock.fetchSkillSource.mockResolvedValueOnce({
    source: {
      type: 'github',
      input: otherRepo,
      url: `https://github.com/${otherRepo}`,
    },
    skills: [{ name, description: 'Renamed', path: '/first' }],
    dispose: async () => {},
  });
  mock.stageProjectSkills.mockImplementation(async (sourceRepo) => ({
    skills: [{ ...staged, repo: sourceRepo }],
    failed: [],
    dispose: async () => {},
  }));
  const app = harness('update', 100, 40);
  await app.ready('Update project skills');
  app.press(tab, enter);
  await app.ready('Review skill contents');
  expect(app.screen()).toContain(`${repo}@${name}`);
  expect(app.screen()).not.toContain(`${otherRepo}@${name}`);
  app.press(escape, escape, escape);
  await app.done;
});

test('labels local skills and asks before removing a managed skill', async () => {
  fixtures();
  const previous = {
    name,
    state: 'managed' as const,
    record: { repo, skill: name, installedAt: '2026-12-20T00:00:00.000Z' },
  };
  mock.listProjectSkills.mockResolvedValue([
    { name: 'local-example', state: 'local' },
    previous,
  ]);
  const app = harness('ls');
  await app.ready('local-example');
  expect(app.screen()).toContain('Local');
  expect(app.screen()).toContain('Managed');
  app.press(down, enter, tab, tab, enter);
  await app.ready('Remove second-result?');
  expect(app.screen()).toContain('.agents/skills/second-result');
  app.press(tab, enter);
  expect(mock.changeProjectSkills).not.toHaveBeenCalled();
  await app.ready('[ Remove ]');
  app.press(enter);
  await app.ready('Removed second-result');
  app.press(enter);
  await app.done;
  expect(mock.changeProjectSkills).toHaveBeenCalledWith(
    '/tmp/agent-skill-project',
    [{ kind: 'remove', previous }],
  );
});
