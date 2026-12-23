import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createEventBus,
  getAgentDir,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionCommandContext,
  ExtensionUIContext,
  RegisteredCommand,
  BashOperations,
  TerminalInputHandler,
  ToolRenderers,
} from '@earendil-works/pi-coding-agent';
import { saveMemory } from '../extensions/memory/store.ts';
import type { OverlayHost } from '@devastion/lib/ui';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import {
  createOverlay,
  glyphSets,
  plain,
  problems,
  theme,
} from '../lib/tests/ui/harness.ts';
import doctor, { sandboxStatus } from '../extensions/doctor.ts';
import followup, { lastFollowups } from '../extensions/followup.ts';
import verify, { failureExcerpt } from '../extensions/verify.ts';
import { startVerification } from '@devastion/telemetry';
import tasks, { readTasks } from '../extensions/tasks.ts';
import { discoverRoles } from '../extensions/subagents/roles.ts';
import { isTrustedWorkspace } from '@devastion/lib';
import type { Sandbox } from '@devastion/lib';

afterEach(() => vi.unstubAllEnvs());
vi.mock(import('@devastion/telemetry'), { spy: true });

function harness(
  cwd: string,
  name: 'tasks' | 'verify' | 'doctor' | 'followup',
  trusted = true,
  beforeFinish: ReadonlyArray<
    'build' | 'check' | 'lint' | 'typecheck' | 'test' | 'knip'
  > = [],
) {
  const manager = SessionManager.inMemory(cwd);
  const events: ExtensionAPI['events'] = createEventBus();
  let handler: RegisteredCommand['handler'] | undefined;
  const listeners = new Map<
    string,
    (
      event: object,
      ctx: ExtensionContext,
    ) => object | void | Promise<object | void>
  >();
  const appendEntry = vi.fn((key: string, data: unknown) =>
    manager.appendCustomEntry(key, data),
  );
  const sendMessage = vi.fn<ExtensionAPI['sendMessage']>();
  let tool:
    | Pick<Parameters<ExtensionAPI['registerTool']>[0], 'execute'>
    | undefined;
  let renderers: ToolRenderers = {};
  const api: Pick<
    ExtensionAPI,
    | 'events'
    | 'appendEntry'
    | 'sendMessage'
    | 'getCommands'
    | 'registerCommand'
    | 'registerTool'
  > & {
    on(
      event: string,
      callback: (
        event: object,
        ctx: ExtensionContext,
      ) => object | void | Promise<object | void>,
    ): void;
  } = {
    events,
    on: (
      event: string,
      callback: (
        event: object,
        ctx: ExtensionContext,
      ) => object | void | Promise<object | void>,
    ) => {
      listeners.set(event, callback);
    },
    registerCommand: (
      key: string,
      command: Parameters<ExtensionAPI['registerCommand']>[1],
    ) => {
      expect(key).toBe(name);
      handler = command.handler;
    },
    registerTool: (definition) => {
      tool = definition;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Tests pass arguments that fit the tool.
      renderers = definition as ToolRenderers;
    },
    appendEntry: (key: string, data?: unknown) => {
      appendEntry(key, data);
    },
    sendMessage,
    getCommands: (): ReturnType<ExtensionAPI['getCommands']> => [
      {
        source: 'prompt',
        name: 'plan',
        sourceInfo: {
          scope: 'project',
          origin: 'top-level',
          source: 'project',
          path: 'path/token=PRIVATE',
        },
      },
    ],
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the Pi registrations used by these commands.
  const pi = api as ExtensionAPI;
  const exec = vi.fn<BashOperations['exec']>();
  const shell = vi.fn(() => ({ exec }));
  const stub: Pick<Sandbox, 'shell'> = { shell };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Only sandbox shell operations are exercised.
  const sandbox = stub as Sandbox;
  if (name === 'doctor') {
    doctor(pi, {
      enabled: ['doctor', 'memory', 'subagents', 'telemetry'],
      sandbox,
      database: join(cwd, 'memory.db'),
      neovim: join(cwd, 'nvim'),
      listRoles: (context) =>
        discoverRoles(
          getAgentDir(),
          context.cwd,
          isTrustedWorkspace(context),
          () => true,
          cwd,
        ),
    });
  }
  if (name === 'followup') {
    followup(pi);
  }
  if (name === 'tasks') {
    tasks(pi);
  }
  if (name === 'verify') {
    verify(pi, sandbox, { beforeFinish });
  }
  if (!handler) {
    throw new Error('Missing command handler');
  }
  const command: RegisteredCommand['handler'] = handler;
  const overlay = createOverlay(55);
  let listener: TerminalInputHandler | undefined;
  const release = vi.fn(() => {
    listener = undefined;
  });
  const select = vi.fn<ExtensionUIContext['select']>();
  const confirm = vi.fn<ExtensionUIContext['confirm']>();
  const input = vi.fn<ExtensionUIContext['input']>();
  const notify = vi.fn<ExtensionUIContext['notify']>();
  const setStatus = vi.fn<ExtensionUIContext['setStatus']>();
  const isProjectTrusted = vi.fn(() => trusted);
  const isIdle = vi.fn(() => true);
  const sessionManager: ExtensionCommandContext['sessionManager'] = manager;
  const setEditorText = vi.fn<ExtensionUIContext['setEditorText']>();
  const getEditorText = vi.fn(() => '');
  const ui: Pick<
    ExtensionUIContext,
    | 'select'
    | 'confirm'
    | 'input'
    | 'notify'
    | 'setStatus'
    | 'onTerminalInput'
    | 'getEditorText'
    | 'setEditorText'
  > &
    Pick<OverlayHost['ui'], 'custom'> = {
    custom: overlay.custom,
    getEditorText,
    setEditorText,
    select,
    confirm,
    input,
    notify,
    setStatus,
    onTerminalInput: (callback: TerminalInputHandler) => {
      listener = callback;
      return release;
    },
  };
  const ctx = {
    cwd,
    mode: 'tui',
    hasUI: true,
    hasPendingMessages: () => false,
    sessionManager,
    isProjectTrusted: () => isProjectTrusted(),
    isIdle: () => isIdle(),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The doctor reports only available model counts.
    modelRegistry: {
      getAvailable: (): ReturnType<
        ExtensionCommandContext['modelRegistry']['getAvailable']
      > => [],
    } as ExtensionCommandContext['modelRegistry'],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Simulate only panel callbacks.
    ui: ui as ExtensionUIContext,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Provide only the context members used by the panel.
  const context = ctx as ExtensionCommandContext;
  const emit = (key: string, event: object = {}) => {
    void listeners.get(key)?.(event, context);
  };
  const emitAsync = (key: string, event: object = {}) =>
    listeners.get(key)?.(event, context);
  emit('project_trust');
  emit('session_start');
  return {
    context,
    manager,
    getEditorText,
    setEditorText,
    appendEntry,
    sendMessage,
    emit,
    emitAsync,
    emitAgentSettled: (aborted = false) => emit('agent_settled', { aborted }),
    startAgent: () => emit('agent_start'),
    select,
    confirm,
    input,
    notify,
    setStatus,
    isProjectTrusted,
    isIdle,
    exec,
    shell,
    release,
    execute: async (input: object) => {
      if (!tool) {
        throw new Error('Missing tasks tool');
      }
      return tool.execute(
        'id',
        input,
        undefined,
        undefined,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The tasks tool only accesses shared context fields.
        ctx as Parameters<typeof tool.execute>[4],
      );
    },
    renderers,
    run: () => command('', context),
    cancel: () => listener?.('\u001b'),
    close: () => overlay.view?.handleInput?.('\u001b'),
    press: (key: string) => overlay.view?.handleInput?.(key),
    async ready() {
      await vi.waitFor(() => expect(overlay.view).toBeDefined());
      for (const width of [18, 40, 80]) {
        expect(problems(overlay.view?.render(width) ?? [], width)).toEqual([]);
      }
      return plain(overlay.view?.render(80) ?? []).join('\n');
    },
  };
}

test.each(glyphSets)(
  'doctor renders %s diagnostics and masks sensitive resources',
  async (glyph) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'doctor-'));
    vi.stubEnv('PI_GLYPHS', glyph);
    vi.stubEnv('OTEL_SDK_DISABLED', 'false');
    vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'https://PRIVATE.example');
    vi.stubEnv('OTEL_EXPORTER_OTLP_TRACES_PROTOCOL', 'http/protobuf');
    vi.stubEnv('OTEL_EXPORTER_OTLP_METRICS_ENDPOINT', 'invalid');
    await saveMemory(join(dir.path, 'memory.db'), 'PRIVATE');
    writeFileSync(
      join(dir.path, 'fixture.md'),
      '---\nname: panel-fixture\ndescription: Check\n---\n',
    );
    const app = harness(dir.path, 'doctor');
    app.exec.mockImplementation(async (_cmd, _cwd, { onData }) => {
      onData(Buffer.from('git available'));
      return { exitCode: 0 };
    });
    const done = app.run();
    const text = await app.ready();
    expect(text).toContain('Agent diagnostics');
    expect(text).toContain('git available');
    expect(text).toContain('panel-fixture');
    expect(text).toMatch(/Memory\s+ok/u);
    expect(text).toMatch(/TRACES\s+configured/u);
    expect(text).toMatch(/METRICS\s+invalid configuration/u);
    expect(text).not.toContain('PRIVATE');
    app.close();
    await done;
  },
);

test('doctor says when nothing restricts tools', () => {
  expect(sandboxStatus(true, 'darwin')).toBe('active');
  expect(sandboxStatus(false, 'darwin')).toBe(
    'off, tools run with your full permissions',
  );
  expect(sandboxStatus(false, 'linux')).toBe(
    'unavailable on linux, tools run with your full permissions',
  );
});

test('doctor reports failed probes and damaged memory without exposing errors', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'doctor-'));
  writeFileSync(join(dir.path, 'memory.db'), 'bad database');
  const app = harness(dir.path, 'doctor', false);
  app.exec.mockRejectedValue(new Error('PRIVATE'));
  const done = app.run();
  const text = await app.ready();
  expect(text).toContain('Probe unavailable');
  expect(text).toContain('untrusted');
  expect(text).toMatch(/Memory\s+unavailable/u);
  expect(text).not.toContain('PRIVATE');
  app.close();
  await done;
});

test('the tasks tool draws its result and keeps the text for the model', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tasks-'));
  const app = harness(dir.path, 'tasks');
  await app.execute({ action: 'add', title: 'Read the parser' });
  await app.execute({ action: 'add', title: 'Update docs' });
  const result = await app.execute({
    action: 'update',
    id: 1,
    state: 'completed',
  });
  expect(result.content).toEqual([
    { type: 'text', text: JSON.stringify(result.details) },
  ]);
  const draw = (value: typeof result, isError = false) => {
    const options = { expanded: false, isPartial: false };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The renderers read only these flags.
    const context = { ...options, isError } as Parameters<
      NonNullable<ToolRenderers['renderCall']>
    >[2];
    return plain([
      ...(app.renderers.renderCall?.({}, theme, context).render(60) ?? []),
      ...(app.renderers
        .renderResult?.(value, options, theme, context)
        .render(60) ?? []),
    ]).map((line) => line.trimEnd());
  };
  expect(draw(result)).toEqual([
    'Tasks 1/2',
    expect.stringMatching(/^\[.\] Read the parser$/u),
    '[ ] Update docs',
  ]);
  const failed = {
    content: [{ type: 'text' as const, text: 'Task not found.' }],
    details: undefined,
  };
  expect(draw(failed, true)).toEqual(['Tasks', 'Task not found.']);
});

test('tasks adds and updates through the panel, restores branch state and clears status', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tasks-'));
  const app = harness(dir.path, 'tasks');
  app.select.mockResolvedValueOnce('Add task');
  app.input.mockResolvedValue('Review 🌍');
  await app.run();
  const id = app.manager.getLeafId();
  if (!id) {
    throw new Error('Missing snapshot');
  }
  expect(readTasks(app.context)).toEqual([
    { id: 1, title: 'Review 🌍', state: 'pending' },
  ]);
  app.select
    .mockResolvedValueOnce('1. [pending] Review 🌍')
    .mockResolvedValueOnce('completed');
  await app.run();
  expect(readTasks(app.context)[0]?.state).toBe('completed');
  expect(app.setStatus).toHaveBeenLastCalledWith('agent.tasks', 'Tasks 1/1');
  app.manager.branch(id);
  app.emit('session_tree');
  expect(app.setStatus).toHaveBeenLastCalledWith('agent.tasks', 'Tasks 0/1');
  app.emit('session_shutdown');
  expect(app.setStatus).toHaveBeenLastCalledWith('agent.tasks', undefined);
});

function reply(manager: SessionManager, text: string) {
  manager.appendMessage({ role: 'user', content: 'Do the work', timestamp: 0 });
  return manager.appendMessage({
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'openai-completions',
    provider: 'test',
    model: 'test',
    stopReason: 'stop',
    timestamp: 0,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  });
}

test('tasks can park and resume work without counting parked items as active', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tasks-'));
  const app = harness(dir.path, 'tasks');
  await app.execute({ title: 'Update the docs', state: 'running' });
  await app.execute({ id: 1, state: 'parked' });
  expect(readTasks(app.context)).toEqual([
    { id: 1, title: 'Update the docs', state: 'parked' },
  ]);
  expect(app.setStatus).toHaveBeenLastCalledWith(
    'agent.tasks',
    'Tasks 0/0 · 1 parked',
  );
  await app.execute({ id: 1, state: 'pending' });
  expect(readTasks(app.context)[0]?.state).toBe('pending');
  expect(app.setStatus).toHaveBeenLastCalledWith('agent.tasks', 'Tasks 0/1');
});

test('followup hints without opening a dialog and only drafts the chosen action', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'followup-'));
  const app = harness(dir.path, 'followup');
  reply(
    app.manager,
    'Done.\n\n### Next steps\n1. Add tests\n2. Check the docs',
  );
  app.emit('agent_settled');
  expect(app.setStatus).toHaveBeenLastCalledWith('followup', '/followup (2)');
  expect(app.select).not.toHaveBeenCalled();
  await app.run();
  expect(app.setEditorText).not.toHaveBeenCalled();
  app.select.mockResolvedValueOnce('Check the docs');
  await app.run();
  expect(app.select.mock.calls.at(-1)?.[1]).toEqual([
    'Add tests',
    'Check the docs',
  ]);
  expect(app.setEditorText).toHaveBeenCalledExactlyOnceWith('Check the docs');
  app.emit('agent_start');
  expect(app.setStatus).toHaveBeenLastCalledWith('followup', undefined);
  reply(
    app.manager,
    'Summary:\n- Not a suggestion\n```\nNext steps:\n- Example\n```',
  );
  app.emit('agent_settled');
  await app.run();
  expect(app.select).toHaveBeenCalledTimes(2);
  app.emit('session_tree');
  expect(app.setStatus).toHaveBeenLastCalledWith('followup', undefined);
  app.emit('session_shutdown');
  expect(app.setStatus).toHaveBeenLastCalledWith('followup', undefined);
});

test('followup parses only final assistant suggestions outside code fences', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'followup-'));
  const manager = SessionManager.inMemory(dir.path);
  reply(
    manager,
    'Summary:\n- Not a suggestion\n```\nNext steps:\n- Example\n```',
  );
  expect(lastFollowups(manager.getBranch())).toEqual([]);
  reply(manager, 'Next steps:\n- First\n- Second');
  expect(lastFollowups(manager.getBranch())).toEqual(['First', 'Second']);
});

test('followup ignores aborted runs, command lines, stale selections and drafts', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'followup-'));
  const app = harness(dir.path, 'followup');
  reply(app.manager, 'Next steps:\n- Test it\n- !echo example\n- /quit');
  app.emit('agent_settled', { aborted: true });
  await app.run();
  expect(app.select).not.toHaveBeenCalled();
  app.emit('agent_settled');
  expect(app.setStatus).toHaveBeenLastCalledWith('followup', '/followup (1)');
  app.select.mockImplementationOnce(async () => {
    app.emit('agent_start');
    return 'Test it';
  });
  await app.run();
  expect(app.setEditorText).not.toHaveBeenCalled();
  reply(app.manager, 'Next steps:\n- Test it');
  app.emitAgentSettled();
  app.getEditorText.mockReturnValue('unfinished draft');
  app.select.mockResolvedValueOnce('Test it');
  await app.run();
  expect(app.setEditorText).not.toHaveBeenCalled();
});

function discover(app: ReturnType<typeof harness>) {
  app.exec
    .mockImplementationOnce(async (_cmd, _cwd, { onData }) => {
      onData(Buffer.from('package.json\n'));
      return { exitCode: 0 };
    })
    .mockImplementationOnce(async (_cmd, _cwd, { onData }) => {
      onData(Buffer.from('{"scripts":{"test":"ignored","build":"ignored"}}'));
      return { exitCode: 0 };
    });
}

test('verify blocks untrusted and busy sessions before discovery', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify', false);
  await app.run();
  expect(app.shell).not.toHaveBeenCalled();
  expect(app.notify).toHaveBeenCalledWith(
    expect.stringContaining('trusted'),
    'warning',
  );
  using trusted = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const busy = harness(trusted.path, 'verify');
  busy.isIdle.mockReturnValue(false);
  await busy.run();
  expect(busy.shell).not.toHaveBeenCalled();
});

test('verify rechecks project trust after a user approves execution', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify');
  discover(app);
  app.select.mockResolvedValueOnce('Run all');
  app.confirm.mockImplementation(async () => {
    app.isProjectTrusted.mockReturnValue(false);
    return true;
  });
  await app.run();
  expect(app.exec).toHaveBeenCalledTimes(2);
  expect(app.appendEntry).not.toHaveBeenCalled();
});

test('verify sends bounded command-status evidence to the next model turn', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify');
  discover(app);
  app.select.mockResolvedValueOnce('npm run test');
  app.confirm.mockResolvedValueOnce(true);
  app.exec.mockImplementationOnce(async (_command, _cwd, { onData }) => {
    onData(Buffer.from('PRIVATE'.repeat(10_000)));
    return { exitCode: 0 };
  });
  const done = app.run();
  await app.ready();
  app.close();
  await done;
  expect(app.sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      customType: 'agent:verification',
      display: true,
      content: expect.stringContaining('npm run test: passed (exit 0'),
    }),
    { triggerTurn: false },
  );
  const evidence = String(app.sendMessage.mock.calls[0]?.[0].content);
  expect(evidence.length).toBeLessThan(1000);
  expect(evidence).not.toContain('PRIVATE');
});

test('marks manual verification evidence stale after an edit and aborted turn', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify');
  discover(app);
  app.select.mockResolvedValueOnce('npm run test');
  app.confirm.mockResolvedValueOnce(true);
  app.exec.mockResolvedValueOnce({ exitCode: 0 });
  const done = app.run();
  await app.ready();
  app.close();
  await done;
  app.emit('tool_result', {
    type: 'tool_result',
    toolName: 'write',
    isError: false,
  });
  app.emitAgentSettled(true);
  const boundary = await app.emitAsync('agent_before_settle', {
    outcome: 'completed',
    continue: false,
    entries: [],
  });
  expect(boundary).toMatchObject({ continue: true });
  expect(JSON.stringify(boundary)).toContain('Verification evidence is stale');
  expect(
    await app.emitAsync('agent_before_settle', {
      outcome: 'completed',
      continue: false,
      entries: [],
    }),
  ).toBeUndefined();
});

test('automatic successful checks send evidence back to the assistant', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify', true, ['test']);
  app.exec.mockImplementation(async (command, _cwd, { onData }) => {
    if (command.startsWith('for f ')) {
      onData(Buffer.from('package.json\npnpm-lock.yaml\n'));
      return { exitCode: 0 };
    }
    if (command === 'cat package.json') {
      onData(Buffer.from('{"scripts":{"test":"vitest run"}}'));
      return { exitCode: 0 };
    }
    return { exitCode: 0 };
  });
  app.emit('tool_result', {
    type: 'tool_result',
    toolName: 'write',
    isError: false,
  });
  const boundary = await app.emitAsync('agent_before_settle', {
    outcome: 'completed',
    continue: false,
    entries: [],
  });
  expect(boundary).toMatchObject({ continue: true });
  expect(JSON.stringify(boundary)).toContain('pnpm run test: passed (exit 0');
});

test('automatic verification returns the same focused failure excerpt', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify', true, ['test']);
  app.exec.mockImplementation(async (command, _cwd, { onData }) => {
    if (command.startsWith('for f ')) {
      onData(Buffer.from('package.json\npnpm-lock.yaml\n'));
      return { exitCode: 0 };
    }
    if (command === 'cat package.json') {
      onData(Buffer.from('{"scripts":{"test":"vitest run"}}'));
      return { exitCode: 0 };
    }
    onData(
      Buffer.from(
        'FAIL tests/example.test.ts: expected 1 to be 2\n' +
          'coverage detail\n'.repeat(500) +
          'Summary: 1 failed, 99 passed',
      ),
    );
    return { exitCode: 1 };
  });
  app.emit('tool_result', {
    type: 'tool_result',
    toolName: 'write',
    isError: false,
  });
  const boundary = await app.emitAsync('agent_before_settle', {
    outcome: 'completed',
    continue: false,
    entries: [],
  });
  expect(boundary).toMatchObject({ continue: true });
  expect(JSON.stringify(boundary)).toContain('pnpm run test: failed (exit 1');
  expect(JSON.stringify(boundary)).toContain(
    'FAIL tests/example.test.ts: expected 1 to be 2',
  );
  expect(JSON.stringify(boundary)).toContain('Summary: 1 failed, 99 passed');
  expect(JSON.stringify(boundary)).toContain('[intermediate output omitted]');
});

test('verification excerpts keep early diagnostics and final summaries under the existing budget', () => {
  const diagnostic = 'FAIL tests/example.test.ts: expected 1 to be 2';
  const output = `${diagnostic}\n${'coverage detail\n'.repeat(500)}Summary: 1 failed, 99 passed`;
  const excerpt = failureExcerpt(output);
  expect(excerpt).toContain(diagnostic);
  expect(excerpt).toContain('Summary: 1 failed, 99 passed');
  expect(excerpt).toContain('[intermediate output omitted]');
  expect(excerpt.length).toBeLessThanOrEqual(3000);
  expect(failureExcerpt('short diagnostic')).toBe('short diagnostic');
  expect(failureExcerpt('unclassified output\n'.repeat(500))).toMatch(
    /^\[intermediate output omitted\][\s\S]*$/u,
  );
});

test('verify runs only approved selections and records masked failures', async () => {
  const finish = vi.fn();
  vi.mocked(startVerification).mockClear().mockReturnValueOnce(finish);
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify');
  discover(app);
  app.exec.mockImplementationOnce(async (_cmd, _cwd, { onData }) => {
    onData(Buffer.from('token\u001b[0m=fixture-marker\n'));
    onData(Buffer.from('token=PRIVATE'));
    return { exitCode: 1 };
  });
  app.select
    .mockResolvedValueOnce('Run all')
    .mockResolvedValueOnce('npm run test');
  app.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const done = app.run();
  const text = await app.ready();
  expect(text).toContain('npm run test');
  expect(text).toContain('exit 1');
  expect(text).not.toContain('fixture-marker');
  expect(JSON.stringify(app.appendEntry.mock.calls)).not.toContain(
    'fixture-marker',
  );
  expect(text).not.toContain('PRIVATE');
  expect(app.exec.mock.calls.map(([cmd]) => cmd).slice(2)).toEqual([
    'npm run test',
  ]);
  expect(startVerification).toHaveBeenCalledExactlyOnceWith(
    app.context,
    expect.any(Number),
  );
  expect(finish).toHaveBeenCalledExactlyOnceWith('error');
  app.close();
  await done;
  expect(app.release).toHaveBeenCalledOnce();
});

test.each(['', 'Keep my draft'])(
  'verify puts failed checks in the editor after the draft %j',
  async (draft) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
    const app = harness(dir.path, 'verify');
    discover(app);
    app.exec.mockImplementationOnce(async (_cmd, _cwd, { onData }) => {
      onData(Buffer.from('```\ntoken=PRIVATE\nexpected 1 to be 2'));
      return { exitCode: 1 };
    });
    app.select.mockResolvedValueOnce('npm run test');
    app.confirm.mockResolvedValueOnce(true);
    app.getEditorText.mockReturnValue(draft);
    const done = app.run();
    expect(await app.ready()).toContain('Fix this');
    app.press('\r');
    await done;
    expect(app.setEditorText).toHaveBeenCalledOnce();
    const text = app.setEditorText.mock.calls[0]?.[0] ?? '';
    expect(text.startsWith(draft || 'Find the cause')).toBe(true);
    expect(text).toContain('`npm run test` failed with exit code 1:');
    expect(text).toContain('expected 1 to be 2\n````');
    expect(text).not.toContain('PRIVATE');
  },
);

test('verify offers no fix when every check passes', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
  const app = harness(dir.path, 'verify');
  discover(app);
  app.exec.mockResolvedValueOnce({ exitCode: 0 });
  app.select.mockResolvedValueOnce('npm run test');
  app.confirm.mockResolvedValueOnce(true);
  const done = app.run();
  const text = await app.ready();
  expect(text).toContain('Back');
  expect(text).not.toContain('Fix this');
  app.close();
  await done;
  expect(app.setEditorText).not.toHaveBeenCalled();
});

test.each([0, null, 'spawn failure'] as const)(
  'verify records one outcome when the command returns %s',
  async (exitCode) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
    const app = harness(dir.path, 'verify');
    const finish = vi.fn();
    vi.mocked(startVerification).mockReturnValueOnce(finish);
    discover(app);
    app.select.mockResolvedValueOnce('npm run test');
    app.confirm.mockResolvedValueOnce(true);
    if (typeof exitCode === 'string') {
      app.exec.mockRejectedValueOnce(new Error(exitCode));
      await app.run();
      expect(app.notify).toHaveBeenCalledWith(
        expect.stringContaining(exitCode),
        'error',
      );
    } else {
      app.exec.mockResolvedValueOnce({ exitCode });
      const done = app.run();
      await app.ready();
      app.close();
      await done;
    }
    expect(finish).toHaveBeenCalledExactlyOnceWith(
      exitCode === 0 ? 'success' : 'error',
    );
  },
);

test.each(['escape', 'shutdown'])(
  'verify cancels on %s and clears status',
  async (source) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'verify-'));
    const app = harness(dir.path, 'verify');
    const finish = vi.fn();
    vi.mocked(startVerification).mockReturnValueOnce(finish);
    discover(app);
    app.exec.mockImplementationOnce(
      async (_cmd, _cwd, { signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new Error('Cancelled')),
            { once: true },
          );
        }),
    );
    app.select.mockResolvedValueOnce('Run all');
    app.confirm.mockResolvedValue(true);
    const done = app.run();
    await vi.waitFor(() => expect(app.exec).toHaveBeenCalledTimes(3));
    if (source === 'escape') {
      expect(app.cancel()).toEqual({ consume: true });
    } else {
      app.emit('session_shutdown');
    }
    await done;
    expect(app.exec).toHaveBeenCalledTimes(3);
    expect(finish).toHaveBeenCalledExactlyOnceWith('cancelled');
    expect(app.release).toHaveBeenCalledOnce();
    expect(app.notify).toHaveBeenCalledWith('Verification cancelled.', 'info');
    expect(app.setStatus).toHaveBeenLastCalledWith('verify', undefined);
  },
);

test('task tool lists, masks, updates and validates task states', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tasks-'));
  const app = harness(dir.path, 'tasks');
  expect((await app.execute({})).details).toEqual([]);
  const created = await app.execute({ title: 'Investigate token=PRIVATE' });
  expect(JSON.stringify(created)).not.toContain('PRIVATE');
  expect(
    (await app.execute({ id: 1, title: 'Verify', state: 'running' })).details,
  ).toEqual([{ id: 1, title: 'Verify', state: 'running' }]);
  await app.execute({ id: 1, state: 'cancelled' });
  expect(app.setStatus).toHaveBeenLastCalledWith('agent.tasks', undefined);
  await expect(app.execute({ title: ' ' })).rejects.toThrow('nonblank');
  await expect(app.execute({ state: 'running' })).rejects.toThrow('ID');
  await expect(app.execute({ id: 99 })).rejects.toThrow('Unknown');
});
