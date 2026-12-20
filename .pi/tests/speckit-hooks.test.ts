import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  composeSteps,
  createRunner,
  HookError,
  parseHookConfig,
  selectHooks,
  stripHookSections,
} from '../extensions/speckit-hooks.ts';

const root = join(import.meta.dirname, '..', '..');
const promptsDir = join(root, '.pi', 'prompts');

function readPrompt(name: string): string {
  return readFileSync(join(promptsDir, `${name}.md`), 'utf8');
}

function project(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), 'speckit-hooks-'));
  for (const [path, content] of Object.entries(files)) {
    const full = join(cwd, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return cwd;
}

function uiStub(answer = true) {
  return {
    confirm: vi.fn(async () => answer),
    notify: vi.fn(),
  };
}

const hooksYaml = `hooks:
  before_plan:
  - extension: git
    command: speckit.git.feature
    enabled: true
    optional: false
    priority: 10
  after_plan:
  - extension: git
    command: speckit.git.commit
    enabled: true
    optional: true
    priority: 10
    prompt: Commit plan changes?
    description: Auto-commit
    condition: null
`;

const commitTemplate = '---\ndescription: commit\n---\nCOMMIT BODY';
const featureTemplate = '---\ndescription: feature\n---\nFEATURE BODY';
const planTemplate = readPrompt('speckit.plan');

describe('stripHookSections', () => {
  it('removes every hook section from each shipped Spec Kit prompt', () => {
    const names = readdirSync(promptsDir)
      .filter((file) => file.startsWith('speckit.') && file.endsWith('.md'))
      .map((file) => file.slice(0, -3));
    const withHooks = names.filter((name) =>
      /hooks\.(before|after)_/.test(readPrompt(name)),
    );
    expect(withHooks.length).toBeGreaterThan(0);
    for (const name of withHooks) {
      const { body, events } = stripHookSections(readPrompt(name));
      expect(body, name).not.toMatch(/hooks\.(before|after)_/);
      expect(events.length, name).toBeGreaterThan(0);
    }
  });

  it('reports the hook events a prompt referenced, in document order', () => {
    const { events } = stripHookSections(planTemplate);
    expect(events).toEqual(['before_plan', 'after_plan']);
  });

  it('keeps the rest of the prompt intact', () => {
    const { body } = stripHookSections(planTemplate);
    expect(body).toContain('## Outline');
    expect(body).toContain('## Completion Report');
    expect(body).not.toContain('Pre-Execution Checks');
  });

  it('ignores heading-like lines inside fenced code blocks', () => {
    const text =
      '## Keep\nSome text\n```\n## Pre-Execution Checks\nhooks.before_x\n```\n## Next\nbody';
    const { body, events } = stripHookSections(text);
    expect(events).toEqual([]);
    expect(body).toBe(text);
  });
});

describe('parseHookConfig', () => {
  it('reads hook entries with defaults', () => {
    const config = parseHookConfig(hooksYaml);
    expect(config.get('before_plan')).toEqual([
      {
        extension: 'git',
        command: 'speckit.git.feature',
        enabled: true,
        optional: false,
        priority: 10,
        prompt: undefined,
        description: undefined,
        condition: undefined,
      },
    ]);
  });

  it('returns no hooks when the file has no hooks key', () => {
    expect(parseHookConfig('installed: []\n').size).toBe(0);
  });

  it('rejects malformed entries', () => {
    expect(() => parseHookConfig('hooks:\n  after_plan: nope\n')).toThrow(
      'must be array',
    );
    expect(() => parseHookConfig('hooks:\n  after_plan: nope\n')).toThrow(
      HookError,
    );
    expect(() =>
      parseHookConfig(
        'hooks:\n  after_plan:\n  - extension: git\n    command: "rm -rf"\n',
      ),
    ).toThrow('/hooks/after_plan/0/command');
    expect(() =>
      parseHookConfig(
        'hooks:\n  after_plan:\n  - extension: git\n    command: speckit.git.commit\n    optional: "yes"\n',
      ),
    ).toThrow('/hooks/after_plan/0/optional');
  });

  it('parses the repository extensions.yml', () => {
    const text = readFileSync(join(root, '.specify', 'extensions.yml'), 'utf8');
    expect(parseHookConfig(text).has('after_converge')).toBe(true);
  });
});

describe('selectHooks', () => {
  it('drops disabled hooks, orders by priority and separates conditional hooks', () => {
    const config = parseHookConfig(`hooks:
  after_plan:
  - extension: a
    command: speckit.a
    priority: 20
  - extension: b
    command: speckit.b
    enabled: false
  - extension: c
    command: speckit.c
    priority: 5
  - extension: d
    command: speckit.d
    condition: config.x is set
`);
    const { runnable, conditional } = selectHooks(config, 'after_plan');
    expect(runnable.map((hook) => hook.command)).toEqual([
      'speckit.c',
      'speckit.a',
    ]);
    expect(conditional.map((hook) => hook.command)).toEqual(['speckit.d']);
  });
});

describe('composeSteps', () => {
  it('returns a single step unchanged', () => {
    expect(
      composeSteps([
        { command: 'speckit.plan', hook: undefined, body: 'PLAN' },
      ]),
    ).toBe('PLAN');
  });

  it('numbers and tags several steps in order', () => {
    const text = composeSteps([
      { command: 'speckit.git.feature', hook: 'before_plan', body: 'FEATURE' },
      { command: 'speckit.plan', hook: undefined, body: 'PLAN' },
    ]);
    expect(text.indexOf('FEATURE')).toBeLessThan(text.indexOf('PLAN'));
    expect(text).toContain(
      '<step number="1" command="/speckit.git.feature" hook="before_plan">',
    );
    expect(text).toContain('<step number="2" command="/speckit.plan">');
  });
});

describe('createRunner', () => {
  it('ignores input that is not a Spec Kit command', async () => {
    const runner = createRunner(vi.fn());
    const result = await runner.input(
      { text: 'hello' },
      {
        cwd: project({}),
        hasUI: true,
        ui: uiStub(),
      },
    );
    expect(result).toEqual({ action: 'continue' });
  });

  it('runs a mandatory before hook and the command, and asks before an optional after hook', async () => {
    const cwd = project({
      '.pi/prompts/speckit.plan.md': planTemplate,
      '.pi/prompts/speckit.git.feature.md': featureTemplate,
      '.pi/prompts/speckit.git.commit.md': commitTemplate,
      '.specify/extensions.yml': hooksYaml,
    });
    const send = vi.fn();
    const ui = uiStub(true);
    const runner = createRunner(send);

    const result = await runner.input(
      { text: '/speckit.plan the auth flow' },
      {
        cwd,
        hasUI: true,
        ui,
      },
    );

    expect(result.action).toBe('transform');
    if (result.action !== 'transform') {
      throw new Error('expected transform');
    }
    expect(result.text).toContain('FEATURE BODY');
    expect(result.text).toContain('the auth flow');
    expect(result.text).not.toContain('hooks.');
    expect(result.text).not.toContain('COMMIT BODY');
    expect(ui.confirm).not.toHaveBeenCalled();

    await runner.settled(false, { cwd, hasUI: true, ui });
    expect(ui.confirm).toHaveBeenCalledWith(
      'Spec Kit hook: /speckit.git.commit',
      'Commit plan changes?\nAuto-commit',
    );
    expect(send).toHaveBeenCalledWith('COMMIT BODY');
  });

  it('sends nothing after settle when the optional hook is declined or the run aborted', async () => {
    const cwd = project({
      '.pi/prompts/speckit.plan.md': planTemplate,
      '.pi/prompts/speckit.git.feature.md': featureTemplate,
      '.pi/prompts/speckit.git.commit.md': commitTemplate,
      '.specify/extensions.yml': hooksYaml,
    });
    const send = vi.fn();
    const runner = createRunner(send);
    await runner.input(
      { text: '/speckit.plan' },
      { cwd, hasUI: true, ui: uiStub() },
    );
    await runner.settled(true, { cwd, hasUI: true, ui: uiStub() });

    await runner.input(
      { text: '/speckit.plan' },
      { cwd, hasUI: true, ui: uiStub(false) },
    );
    await runner.settled(false, { cwd, hasUI: true, ui: uiStub(false) });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps optional hooks from an earlier command when a later command is submitted before the run settles', async () => {
    const specifyTemplate =
      '---\ndescription: specify\n---\n## Pre-Execution Checks\nhooks.before_specify\n\n## Body\nSPECIFY BODY';
    const cwd = project({
      '.pi/prompts/speckit.plan.md': planTemplate,
      '.pi/prompts/speckit.specify.md': specifyTemplate,
      '.pi/prompts/speckit.git.feature.md': featureTemplate,
      '.pi/prompts/speckit.git.commit.md': commitTemplate,
      '.specify/extensions.yml': hooksYaml,
    });
    const send = vi.fn();
    const ui = uiStub(true);
    const runner = createRunner(send);
    const context = { cwd, hasUI: true, ui };

    await runner.input({ text: '/speckit.plan' }, context);
    await runner.input({ text: '/speckit.specify' }, context);
    await runner.settled(false, context);

    expect(ui.confirm).toHaveBeenCalledWith(
      'Spec Kit hook: /speckit.git.commit',
      'Commit plan changes?\nAuto-commit',
    );
    expect(send).toHaveBeenCalledWith('COMMIT BODY');
  });

  it('runs the command without hooks when extensions.yml is missing', async () => {
    const cwd = project({ '.pi/prompts/speckit.plan.md': planTemplate });
    const runner = createRunner(vi.fn());
    const result = await runner.input(
      { text: '/speckit.plan x' },
      {
        cwd,
        hasUI: true,
        ui: uiStub(),
      },
    );
    expect(result.action).toBe('transform');
    if (result.action !== 'transform') {
      throw new Error('expected transform');
    }
    expect(result.text).toContain('## Outline');
    expect(result.text).not.toContain('<step');
  });

  it('reports an unreadable extensions.yml and runs no hooks', async () => {
    const cwd = project({
      '.pi/prompts/speckit.plan.md': planTemplate,
      '.specify/extensions.yml': 'hooks: [unclosed',
    });
    const ui = uiStub();
    const runner = createRunner(vi.fn());
    const result = await runner.input(
      { text: '/speckit.plan' },
      {
        cwd,
        hasUI: true,
        ui,
      },
    );
    expect(ui.notify).toHaveBeenCalledWith(
      expect.stringContaining('could not be read'),
      'error',
    );
    expect(result.action).toBe('transform');
    if (result.action !== 'transform') {
      throw new Error('expected transform');
    }
    expect(result.text).not.toContain('<step');
  });

  it('fails closed when a hook template is missing', async () => {
    const cwd = project({
      '.pi/prompts/speckit.plan.md': planTemplate,
      '.specify/extensions.yml': hooksYaml,
    });
    const ui = uiStub();
    const runner = createRunner(vi.fn());
    const result = await runner.input(
      { text: '/speckit.plan' },
      {
        cwd,
        hasUI: true,
        ui,
      },
    );
    expect(result).toEqual({ action: 'handled' });
    expect(ui.notify).toHaveBeenCalledWith(
      expect.stringContaining(
        'no prompt template for hook /speckit.git.feature',
      ),
      'error',
    );
  });
});
