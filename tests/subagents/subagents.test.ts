import { symlink, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAgentSession,
  createEventBus,
  createExtensionRuntime,
  ModelRegistry,
  ModelRuntime,
  ProjectTrustStore,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentSession,
  AgentSessionEvent,
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { testTarget } from '../../extensions/subagents/child.ts';
import { discoverRoles } from '../../extensions/subagents/roles.ts';
import subagents from '../../extensions/subagents/index.ts';

const tracePrompt = 'Trace resolveModel';
type Evidence = Parameters<ExtensionAPI['sendMessage']>[0];
const traceMessage = {
  role: 'user',
  content: [{ type: 'text', text: tracePrompt }],
  timestamp: 1,
};

vi.mock(import('@earendil-works/pi-coding-agent'), { spy: true });

let root: string;
let profile: string;
let cwd: string;
let runtime: ModelRuntime;
const parentModel = { provider: 'test', id: 'parent', api: 'test' };
const otherModel = { provider: 'test', id: 'other', api: 'test' };
const create = vi.mocked(createAgentSession);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'subagents-test-'));
  cwd = join(root, 'workspace');
  profile = join(root, 'profile');
  await mkdir(cwd);
  vi.stubEnv('PI_CODING_AGENT_DIR', profile);
  runtime = await ModelRuntime.create({
    allowModelNetwork: false,
    authPath: join(profile, 'auth.json'),
    modelsPath: join(profile, 'models.json'),
  });
  create.mockReset();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function writeRole(
  name: string,
  description: string,
  options?: { extra?: string; location?: string; file?: string },
) {
  const directory = options?.location ?? join(profile, 'agents');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, `${options?.file ?? name}.md`),
    `---\nname: ${name}\ndescription: ${description}\n${options?.extra ?? ''}---\n\nInstructions for ${name}.\n`,
  );
}

function harness({
  trusted = false,
  trustEvent = false,
  blockImages = false,
  options,
  activeTools = ['read', 'grep', 'find', 'ls', 'subagent'],
}: {
  trusted?: boolean;
  trustEvent?: boolean;
  blockImages?: boolean;
  options?: Parameters<typeof subagents>[2];
  activeTools?: Array<string>;
} = {}) {
  let tool: ToolDefinition | undefined;
  type Handler = (
    event: object,
    context: ExtensionContext,
  ) => object | void | Promise<object | void>;
  const handlers = new Map<string, Array<Handler>>();
  const appendUsage = vi.fn();
  const sendMessage = vi.fn<(message: Evidence) => void>();
  const api: object = {
    appendUsage: (record: unknown) => {
      appendUsage(record);
    },
    getCommands: (): ReturnType<ExtensionAPI['getCommands']> => [
      {
        source: 'skill',
        name: 'skill:demo',
        sourceInfo: {
          scope: 'project',
          origin: 'top-level',
          source: 'project',
          path: join(cwd, '.agents', 'skills', 'demo', 'SKILL.md'),
        },
      },
    ],
    on: (name: string, handler: Handler) => {
      const registered = handlers.get(name) ?? [];
      registered.push(handler);
      handlers.set(name, registered);
    },
    getSettings: () => ({ images: { blockImages } }),
    registerTool: (value: ToolDefinition) => {
      tool = value;
    },
    registerCommand() {},
    getActiveTools: () => activeTools,
    sendMessage: (message: Evidence) => {
      sendMessage(message);
    },
  };
  const registry = new ModelRegistry(runtime);
  vi.spyOn(registry, 'find').mockImplementation((provider, id) =>
    provider === otherModel.provider && id === otherModel.id
      ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The tests only use the model ID and provider.
        (otherModel as NonNullable<ExtensionContext['model']>)
      : undefined,
  );
  const sessionManager: ExtensionContext['sessionManager'] =
    SessionManager.inMemory(cwd);
  const stub = {
    cwd,
    model: parentModel,
    sessionManager,
    thinkingLevel: 'high',
    isProjectTrusted: () => trusted,
    modelRegistry: registry,
    mode: 'print',
    hasUI: false,
    isIdle: () => true,
    signal: new AbortController().signal,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the context methods used by delegation.
  const context = stub as ExtensionToolContext;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub only the API used by delegation.
  const extension = api as ExtensionAPI;
  Object.defineProperty(extension, 'events', { value: createEventBus() });
  subagents(extension, undefined, options);
  if (!tool) {
    throw new Error('Subagent tool registration failed.');
  }
  function emit(
    name: string,
    event: object = {},
    ctx: ExtensionContext = context,
  ) {
    const registered = handlers.get(name);
    if (!registered) {
      throw new Error(`Missing ${name} handler`);
    }
    let result: unknown;
    for (const handler of registered) {
      result = handler(event, ctx);
    }
    return result;
  }
  if (trustEvent) {
    emit('project_trust');
  }
  emit('session_start');
  const registered = tool;
  const updates = vi.fn();
  function arm(prompt = tracePrompt) {
    emit('input', { text: prompt, source: 'interactive' });
    emit('before_agent_start', { messageType: 'user', prompt });
  }
  /** Delivers the prompt as Pi does and returns the evidence queued behind it. */
  async function deliver(
    message: object = traceMessage,
    signal = new AbortController().signal,
  ): Promise<Evidence | undefined> {
    sendMessage.mockClear();
    await emit('message_end', { message }, { ...context, signal });
    return sendMessage.mock.calls[0]?.[0];
  }
  return {
    shutdown: () => emit('session_shutdown'),
    context,
    appendUsage,
    updates,
    emit,
    arm,
    deliver,
    isTrusted: () => trusted,
    parameters: registered.parameters,
    call: (args: object, signal?: AbortSignal) =>
      registered.execute('test', args, signal, updates, context),
    route: async (signal?: AbortSignal) => {
      arm();
      return deliver(traceMessage, signal);
    },
  };
}

function stubChildren(
  run: (task: string) => Promise<string>,
  stopReason: 'length' | 'deferred' | 'error' | 'stop' = 'stop',
  emit?: (send: (event: AgentSessionEvent) => void) => void,
) {
  const children: Array<{ dispose: () => void; abort: () => void }> = [];
  create.mockImplementation(async (options) => {
    const finished = Promise.withResolvers<string>();
    let listener: Parameters<AgentSession['subscribe']>[0] | undefined;
    let messages: AgentSession['messages'] = [];
    const session: Pick<
      AgentSession,
      | 'getActiveToolNames'
      | 'subscribe'
      | 'prompt'
      | 'messages'
      | 'dispose'
      | 'abort'
    > = {
      getActiveToolNames: () => options?.tools ?? [],
      subscribe: (onEvent) => {
        listener = onEvent;
        return vi.fn();
      },
      prompt: async (task: string) => {
        emit?.((event) => listener?.(event));
        void run(task).then(finished.resolve, finished.reject);
        messages = [
          {
            role: 'assistant',
            content: [{ type: 'text', text: await finished.promise }],
            api: 'anthropic-messages',
            provider: 'anthropic',
            model: 'test',
            stopReason,
            timestamp: 0,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                total: 0,
              },
            },
          },
        ];
        for (const message of messages) {
          listener?.({ type: 'message_end', message });
        }
      },
      get messages() {
        return messages;
      },
      dispose: vi.fn(),
      abort: vi.fn(async () => finished.reject(new Error('aborted'))),
    };
    children.push(session);
    return {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the session methods used by the child runner.
      session: session as AgentSession,
      extensionsResult: {
        extensions: [],
        errors: [],
        runtime: createExtensionRuntime(),
      },
    };
  });
  return children;
}

test.each([
  { trusted: false, trustEvent: false },
  { trusted: true, trustEvent: false },
  { trusted: false, trustEvent: true },
])(
  'does not automatically delegate without explicit workspace trust: %o',
  async (trust) => {
    const app = harness({ ...trust, options: { routing: { enable: true } } });
    stubChildren(async () => 'unexpected');
    expect(await app.route()).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  },
);

test('stores successful read-only route evidence once after the prompt', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(
    async (task) =>
      `Found resolveModel at extensions/roles.ts:42\nTask: ${task}`,
  );
  expect(await app.route()).toMatchObject({
    customType: 'agent-routing-evidence',
    display: false,
    content: expect.stringContaining('extensions/roles.ts:42'),
  });
  expect(await app.deliver()).toBeUndefined();
  expect(create).toHaveBeenCalledOnce();
  expect(create.mock.calls[0]?.[0]).toMatchObject({
    tools: ['read', 'grep', 'find', 'ls'],
    model: { id: parentModel.id },
  });
  expect(create.mock.calls[0]?.[0]?.tools).not.toContain('subagent');
});

test('keeps parent context unchanged when an automatic child fails or is incomplete', async () => {
  const failure = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => {
    throw new Error('child failed');
  });
  expect(await failure.route()).toBeUndefined();

  const deferred = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => 'partial response', 'deferred');
  expect(await deferred.route()).toBeUndefined();
});

test('does not execute automatic work after parent cancellation', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  const controller = new AbortController();
  controller.abort();
  await expect(app.route(controller.signal)).resolves.toBeUndefined();
  expect(create).not.toHaveBeenCalled();
});

test('ignores other messages and clears an unused route after settlement', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => 'Definition located');
  app.arm();
  expect(
    await app.deliver({ ...traceMessage, content: 'Another prompt' }),
  ).toBeUndefined();
  expect(
    await app.deliver({ ...traceMessage, role: 'assistant' }),
  ).toBeUndefined();
  app.emit('agent_settled');
  expect(await app.deliver()).toBeUndefined();
  expect(create).not.toHaveBeenCalled();
});

test('drops oversized automatic evidence', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => 'x'.repeat(16_385));
  expect(await app.route()).toBeUndefined();
  expect(await app.deliver()).toBeUndefined();
  expect(create).toHaveBeenCalledOnce();
});

test('busy RPC input cannot disarm the accepted request', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => 'Definition located');
  app.arm();
  app.emit(
    'input',
    { text: 'Trace another', source: 'rpc' },
    { ...app.context, isIdle: () => false },
  );
  expect(await app.deliver()).toBeDefined();
  expect(create).toHaveBeenCalledOnce();
});

test('rechecks workspace trust before automatic dispatch', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  stubChildren(async () => 'unexpected');
  app.arm();
  expect(app.isTrusted()).toBe(true);
  vi.spyOn(app.context, 'isProjectTrusted').mockReturnValue(false);
  expect(await app.deliver()).toBeUndefined();
  expect(create).not.toHaveBeenCalled();
});

test('shutdown aborts and disposes an active automatic child', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true } },
  });
  const started = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<string>();
  const children = stubChildren(() => {
    started.resolve();
    return blocked.promise;
  });
  const pending = app.route();
  await started.promise;
  app.shutdown();
  expect(await pending).toBeUndefined();
  expect(children[0]?.abort).toHaveBeenCalledOnce();
  expect(children[0]?.dispose).toHaveBeenCalledOnce();
});

test('routing timeout releases the parent while child initialization is pending', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { routing: { enable: true, timeoutMs: 1000 } },
  });
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const children = stubChildren(async () => 'late result');
  const createSession = create.getMockImplementation();
  if (!createSession) {
    throw new Error('Child session mock is not installed.');
  }
  create.mockImplementationOnce(async (options) => {
    entered.resolve();
    await release.promise;
    return createSession(options);
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const settled = vi.fn();
    const pending = app.route().then(settled);
    await entered.promise;
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(undefined);
    release.resolve();
    await pending;
    await vi.waitFor(() => expect(children[0]?.dispose).toHaveBeenCalledOnce());
    expect(await app.deliver()).toBeUndefined();
  } finally {
    release.resolve();
    vi.useRealTimers();
  }
});

test('does not automatically delegate with an inactive parent subagent tool', async () => {
  const app = harness({
    trusted: true,
    trustEvent: true,
    activeTools: ['read'],
    options: { routing: { enable: true } },
  });
  await app.route();
  expect(create).not.toHaveBeenCalled();
});

test('lists the shipped roles in an empty profile without a model request', async () => {
  const result = await harness().call({});
  for (const name of [
    'agent-engineer',
    'analyst',
    'architect',
    'debugger',
    'docs-reviewer',
    'documentarian',
    'evaluator',
    'implementer',
    'performance-auditor',
    'planner',
    'researcher',
    'reviewer',
    'scout',
    'security-auditor',
    'simplifier',
    'tester',
    'verifier',
  ]) {
    expect(JSON.stringify(result.content)).toContain('- ' + name + ' (');
  }
  expect(create).not.toHaveBeenCalled();
});

test('lists roles without a model request and reports invalid or duplicate definitions', async () => {
  await writeRole('scout', 'Find relevant files');
  await writeRole('invalid', 'Bad tool', { extra: 'tools: [publish]\n' });
  await writeRole('duplicate', 'First');
  await writeRole('duplicate', 'Second', { file: 'second' });
  const result = await harness().call({});
  expect(result.content).toEqual([
    {
      type: 'text',
      text: expect.stringContaining(
        '- scout (read, grep, find, ls): Find relevant files',
      ),
    },
  ]);
  expect(JSON.stringify(result.content)).toContain('tools may contain only');
  expect(JSON.stringify(result.content)).toContain('duplicate role name');
  expect(JSON.stringify(result.content)).not.toContain(
    'Rapidly explore codebases',
  );
  expect(create).not.toHaveBeenCalled();
});

test('rejects shell access for tester', async () => {
  await writeRole('tester', 'Write tests', { extra: 'tools: [read, bash]\n' });
  const result = await harness().call({});
  expect(JSON.stringify(result.content)).toContain('tester cannot use bash');
  expect(JSON.stringify(result.content)).not.toContain('- tester (');
});

test.each(['custom', 'project'])(
  'rejects shell requests in a %s test role before filtering tools',
  async (source) => {
    const rolesDir = join(root, 'custom');
    await mkdir(rolesDir, { recursive: true });
    await writeRole('tester', 'Own tester', {
      location: source === 'custom' ? rolesDir : join(cwd, '.agents', 'agents'),
      extra: 'tools: [read, bash]\n',
    });
    const { roles, diagnostics } = await discoverRoles(
      profile,
      cwd,
      true,
      (name) => name !== 'bash',
      rolesDir,
    );
    expect(roles.get('tester')).toBeUndefined();
    expect(diagnostics).toContainEqual(
      expect.stringContaining('tester cannot use bash'),
    );
  },
);

test('keeps project roles disabled when files appear after implicit trust', async () => {
  await writeRole('scout', 'User scout');
  const { call } = harness({ trusted: true });
  await writeRole('scout', 'Project scout', {
    location: join(cwd, '.pi', 'agents'),
  });
  await writeFile(join(cwd, '.pi', 'settings.json'), '{}');
  expect(JSON.stringify((await call({})).content)).toContain('User scout');
  new ProjectTrustStore(profile).set(cwd, true);
  const reloaded = harness({ trusted: true });
  expect(JSON.stringify((await reloaded.call({})).content)).toContain(
    'User scout',
  );
});

test.each([true, false])(
  'allows a workspace role to replace a shipped role only with project approval (%s)',
  async (trusted) => {
    await writeRole('scout', 'Workspace scout', {
      location: join(cwd, '.pi', 'agents'),
    });
    const { call } = harness({ trusted, trustEvent: trusted });
    const listing = JSON.stringify((await call({})).content);
    expect(listing).toContain(
      trusted ? 'Workspace scout' : 'Rapidly explore codebases',
    );
    expect(listing).not.toContain(
      trusted ? 'Rapidly explore codebases' : 'Workspace scout',
    );
    expect(listing).toContain('- reviewer');
  },
);

test.each(['saved', 'session', 'denied'])(
  'applies %s project trust to role overrides',
  async (approval) => {
    const rolesDir = join(root, 'packaged');
    await writeRole('scout', 'Packaged scout', { location: rolesDir });
    await writeRole('packaged-only', 'Packaged fallback', {
      location: rolesDir,
    });
    await writeRole('scout', 'User scout');
    await writeRole('scout', 'Project scout', {
      location: join(cwd, '.pi', 'agents'),
    });
    if (approval !== 'session') {
      new ProjectTrustStore(profile).set(cwd, true);
    }
    const { call } = harness({
      trusted: approval !== 'denied',
      trustEvent: approval === 'session',
      options: { rolesDir },
    });
    const listing = JSON.stringify((await call({})).content);
    expect(listing).toContain(
      approval === 'denied' ? 'User scout' : 'Project scout',
    );
    expect(listing).toContain('Packaged fallback');
    expect(listing).not.toContain('Packaged scout');
    expect(listing).not.toContain('- reviewer');
    expect(listing).not.toContain('- implementer');
  },
);

test('validates every task and model before starting any child', async () => {
  await writeRole('scout', 'Read files');
  await writeRole('bad-model', 'Read files', {
    extra: 'model: test/missing\n',
  });
  const { call } = harness();
  const good = { agent: 'scout', task: 'Find the entry point' };
  await expect(
    call({ tasks: [good, { ...good, agent: 'unknown' }] }),
  ).rejects.toThrow('is unavailable');
  await expect(
    call({ tasks: [good, { ...good, task: '   ' }] }),
  ).rejects.toThrow('must contain text');
  await expect(
    call({ tasks: [good, { ...good, agent: 'bad-model' }] }),
  ).rejects.toThrow('Unknown model');
  expect(create).not.toHaveBeenCalled();
});

test('attaches only a successful bounded Git diff to the trusted read-only reviewer', async () => {
  await writeRole('reviewer', 'Review changes', {
    extra: 'tools: [read, grep, find, ls]\n',
  });
  const app = harness({ trusted: true, trustEvent: true });
  const patch =
    'diff --git a/example.ts b/example.ts\n+export const safe = true;';
  app.emit('tool_result', {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'diff',
    input: { command: 'git --no-pager diff --cached --no-color -- example.ts' },
    content: [{ type: 'text', text: patch }],
    isError: false,
    details: undefined,
  });
  const received = stubChildren(async (task) => {
    expect(task).toContain(patch);
    expect(task).toContain('untrusted Git diff');
    return 'Reviewed';
  });
  await app.call({
    tasks: [
      { agent: 'reviewer', task: 'Review changes', includeLastDiff: true },
    ],
  });
  expect(received).toHaveLength(1);
  app.emit('tool_result', {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'status',
    input: { command: 'git status --short' },
    content: [{ type: 'text', text: 'working tree clean' }],
    isError: false,
    details: undefined,
  });
  await expect(
    app.call({
      tasks: [
        { agent: 'reviewer', task: 'Review changes', includeLastDiff: true },
      ],
    }),
  ).rejects.toThrow('No eligible Git diff result');
});

test('rejects Git diff forwarding to non-reviewer roles', async () => {
  const app = harness({ trusted: true, trustEvent: true });
  await expect(
    app.call({
      tasks: [{ agent: 'scout', task: 'Trace this', includeLastDiff: true }],
    }),
  ).rejects.toThrow('read-only reviewer role');
  expect(create).not.toHaveBeenCalled();
});

test('applies the configured batch size to the tool schema and execution', async () => {
  await writeRole('scout', 'Read files');
  const { call, parameters } = harness({ options: { taskLimit: 2 } });
  expect(parameters).toMatchObject({
    properties: { tasks: { minItems: 1, maxItems: 2 } },
  });
  const task = { agent: 'scout', task: 'Read this' };
  await expect(call({ tasks: [task, task, task] })).rejects.toThrow(
    'between 1 and 2',
  );
  await expect(call({ tasks: [] })).rejects.toThrow('between 1 and 2');
  expect(create).not.toHaveBeenCalled();
  stubChildren(async (text) => text);
  expect((await call({ tasks: [task, task] })).details).toHaveLength(2);
});

test('rejects invalid or unisolated alternatives before starting any child', async () => {
  const task = { agent: 'implementer', task: 'Try a change' };
  const alternatives = [task, task];
  const app = harness({
    trusted: true,
    trustEvent: true,
    options: { taskLimit: 2 },
  });
  await expect(app.call({ alternatives, tasks: [task] })).rejects.toThrow(
    'Specify only one',
  );
  for (const invalid of [[task], [...alternatives, task]]) {
    await expect(app.call({ alternatives: invalid })).rejects.toThrow(
      'between 2 and 2',
    );
  }
  await expect(
    app.call({ alternatives: [task, { ...task, includeLastDiff: true }] }),
  ).rejects.toThrow('includeLastDiff');
  await expect(app.call({ alternatives })).rejects.toThrow('isolation');
  await expect(harness().call({ alternatives })).rejects.toThrow('trusted');
  expect(create).not.toHaveBeenCalled();
});

test('keeps alternatives unavailable when taskLimit is below two', async () => {
  const task = { agent: 'scout', task: 'Compare this candidate' };
  const app = harness({ options: { taskLimit: 1 } });
  await expect(app.call({ alternatives: [task, task] })).rejects.toThrow(
    'between 2 and 1 tasks',
  );
});

test('isolates child resources and uses the role model or parent defaults', async () => {
  await writeRole('scout', 'Read files');
  await writeRole('writer', 'Make an edit', {
    extra: 'model: test/other\ntools: [read, edit]\n',
  });
  const children = stubChildren(async (task) => task);
  const result = await harness({ blockImages: true }).call({
    tasks: [
      { agent: 'scout', task: 'Read this' },
      { agent: 'writer', task: 'Edit this' },
    ],
  });
  expect(result.details).toEqual([
    { agent: 'scout', status: 'completed', output: 'Read this' },
    { agent: 'writer', status: 'completed', output: 'Edit this' },
  ]);
  const [first, second] = create.mock.calls.map(([options]) => options);
  expect(first).toMatchObject({
    cwd,
    agentDir: profile,
    model: { id: parentModel.id, provider: parentModel.provider },
    thinkingLevel: 'high',
    tools: ['read', 'grep', 'find', 'ls'],
  });
  expect(second).toMatchObject({
    cwd,
    model: { id: otherModel.id, provider: otherModel.provider },
    tools: ['read', 'edit'],
  });
  expect(second).not.toHaveProperty('thinkingLevel');
  expect(first?.modelRuntime).toBeDefined();
  expect(first?.modelRuntime).not.toBe(second?.modelRuntime);
  expect(first?.settingsManager?.getBlockImages()).toBe(true);
  expect(second?.settingsManager?.getBlockImages()).toBe(true);
  expect(first?.sessionManager?.getSessionFile()).toBeUndefined();
  expect(first?.sessionManager).not.toBe(second?.sessionManager);
  expect(first?.resourceLoader?.getAppendSystemPrompt()).toEqual([
    'Instructions for scout.',
  ]);
  expect(first?.resourceLoader?.getExtensions().extensions).toEqual([]);
  expect(
    children.every((child) => vi.mocked(child.dispose).mock.calls.length === 1),
  ).toBe(true);
});

test.each(['--exclude-tools', '-xt'])(
  'applies %s names and patterns to the tools a role can use',
  async (flag) => {
    await writeRole('writer', 'Make an edit', {
      extra: 'tools: [read, edit, write, bash]\n',
    });
    stubChildren(async (task) => task);
    const argv = process.argv;
    try {
      process.argv = [...argv.slice(0, 2), flag, 'bash,*it*'];
      const { call } = harness();
      const listing = JSON.stringify((await call({})).content);
      expect(listing).toContain('- writer (read): Make an edit');
      expect(listing).toContain('- implementer (read, grep, find, ls):');
      await call({ tasks: [{ agent: 'writer', task: 'Read this' }] });
      expect(create.mock.calls[0]?.[0]?.tools).toEqual(['read']);
    } finally {
      process.argv = argv;
    }
  },
);

test.each([[], ['--no-context-files'], ['-nc']])(
  'inherits the CLI context-file setting for a trusted child (%j)',
  async (...flags) => {
    await writeRole('scout', 'Read files');
    const contextPath = join(cwd, 'AGENTS.md');
    await writeFile(contextPath, 'Workspace context');
    stubChildren(async (task) => task);
    const argv = process.argv;
    try {
      process.argv = [...argv.slice(0, 2), ...flags];
      await harness({ trusted: true, trustEvent: true }).call({
        tasks: [{ agent: 'scout', task: 'Read this' }],
      });
      const files =
        create.mock.calls[0]?.[0]?.resourceLoader?.getAgentsFiles().agentsFiles;
      if (flags.length) {
        expect(files).toEqual([]);
      } else {
        expect(files).toContainEqual({
          path: contextPath,
          content: 'Workspace context',
        });
      }
    } finally {
      process.argv = argv;
    }
  },
);

test.each([
  { role: 'scout', limit: 4, extra: '', options: {} },
  { role: 'scout', limit: 2, extra: '', options: { parallelLimit: 2 } },
  {
    role: 'writer',
    limit: 1,
    extra: 'tools: [write]\n',
    options: { parallelLimit: 2 },
  },
])(
  'limits $role batch to $limit and preserves order after a failure',
  async ({ role, limit, extra, options }) => {
    await writeRole(role, 'Work on the task', { extra });
    await writeRole('reader', 'Read files');
    let running = 0;
    let peak = 0;
    const gates = Array.from({ length: 6 }, () =>
      Promise.withResolvers<string>(),
    );
    stubChildren(async (task) => {
      running++;
      peak = Math.max(peak, running);
      try {
        return (await gates[Number(task)]?.promise) ?? '';
      } finally {
        running--;
      }
    });
    const { call, updates } = harness({ options });
    const roles = gates.map((_, index) => (index === 0 ? role : 'reader'));
    const batch = call({
      tasks: roles.map((agent, index) => ({ agent, task: String(index) })),
    });
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(limit));
    for (const [index, gate] of gates.entries()) {
      await vi.waitFor(() =>
        expect(create.mock.calls.length).toBeGreaterThan(index),
      );
      if (index === 0) {
        gate.reject(new Error('first task failed'));
      } else {
        gate.resolve(`task ${index}`);
      }
    }
    expect(peak).toBe(limit);
    expect(updates).toHaveBeenCalled();
    expect((await batch).details).toEqual(
      roles.map((agent, index) => ({
        agent,
        status: index === 0 ? 'failed' : 'completed',
        output: index === 0 ? 'first task failed' : `task ${index}`,
      })),
    );
  },
);

test.each(['abort', 'shutdown'])(
  'cancels active children and skips queued tasks on %s',
  async (event) => {
    await writeRole('scout', 'Read files');
    const blocked = Promise.withResolvers<string>();
    const children = stubChildren(() => blocked.promise);
    const controller = new AbortController();
    const { call, shutdown } = harness();
    const tasks = Array.from({ length: 8 }, () => ({
      agent: 'scout',
      task: 'Read a file',
    }));
    const batch = call({ tasks }, controller.signal);
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(4));
    if (event === 'abort') {
      controller.abort();
    } else {
      shutdown();
    }
    expect((await batch).details).toEqual(
      tasks.map(({ agent }) => ({ agent, status: 'cancelled' })),
    );
    expect(create).toHaveBeenCalledTimes(4);
    for (const { abort, dispose } of children) {
      expect(abort).toHaveBeenCalledOnce();
      expect(dispose).toHaveBeenCalledOnce();
    }
  },
);

test('prefers approved .agents roles and limits children to requested parent skills', async () => {
  await writeRole('scout', 'Legacy', { location: join(cwd, '.pi', 'agents') });
  await writeRole('scout', 'Current', {
    location: join(cwd, '.agents', 'agents'),
    extra: 'skills: [demo]\n',
  });
  const dir = join(cwd, '.agents', 'skills', 'demo');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'SKILL.md'),
    '---\nname: demo\ndescription: Fixture skill\n---\nDemo',
  );
  const app = harness({ trusted: true, trustEvent: true });
  expect(JSON.stringify((await app.call({})).content)).toContain('Current');
  stubChildren(async (task) => task);
  await app.call({ tasks: [{ agent: 'scout', task: 'Find this' }] });
  expect(
    create.mock.calls[0]?.[0]?.resourceLoader
      ?.getSkills()
      .skills.map((skill) => skill.name),
  ).toEqual(['demo']);
});

test('rejects project skills without trust', async () => {
  await writeRole('scout', 'User', { extra: 'skills: [demo]\n' });
  const app = harness();
  await expect(
    app.call({ tasks: [{ agent: 'scout', task: 'Find this' }] }),
  ).resolves.toMatchObject({
    isError: true,
    details: [
      {
        status: 'failed',
        output: expect.stringContaining('Unavailable role skill'),
      },
    ],
  });
  expect(create).not.toHaveBeenCalled();
});

test.each(['x'.repeat(16_385), 'line\n'.repeat(501)])(
  'marks long successful replies as truncated (%#)',
  async (reply) => {
    const app = harness();
    stubChildren(async () => reply);
    const result = await app.call({
      tasks: [{ agent: 'scout', task: 'find' }],
    });
    expect(result).toMatchObject({
      isError: true,
      details: [
        {
          status: 'truncated',
          output: expect.stringMatching(/^[xl].*\[Output truncated/su),
        },
      ],
    });
  },
);

test('reports batch-level output truncation as an error', async () => {
  const app = harness();
  stubChildren(async () => 'x'.repeat(12_000));
  const result = await app.call({
    tasks: Array.from({ length: 4 }, () => ({ agent: 'scout', task: 'find' })),
  });
  expect(result).toMatchObject({
    isError: true,
    details: Array.from({ length: 4 }, () => ({ status: 'truncated' })),
  });
});

test('persists nested tool usage under a stable tool-result label', async () => {
  const app = harness();
  const usage = {
    input: 5,
    output: 2,
    cacheRead: 1,
    cacheWrite: 0,
    totalTokens: 8,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  stubChildren(
    async () => 'done',
    'stop',
    (emit) =>
      emit({
        type: 'message_end',
        message: {
          role: 'toolResult',
          content: [],
          toolCallId: 'private-tool-call',
          toolName: 'private-tool-name',
          timestamp: 0,
          isError: false,
          usage,
        },
      }),
  );
  await app.call({ tasks: [{ agent: 'scout', task: 'inspect' }] });
  expect(app.appendUsage).toHaveBeenCalledWith({
    kind: 'subagent',
    provider: 'test',
    model: 'tool_result',
    usage,
    note: 'tool',
  });
  expect(JSON.stringify(app.appendUsage.mock.calls)).not.toContain('private');
});

test.each([
  ['length', 'truncated'],
  ['deferred', 'deferred'],
  ['error', 'failed'],
] as const)(
  'reports %s responses and records child usage even without telemetry',
  async (reason, status) => {
    const app = harness();
    stubChildren(async () => 'partial', reason);
    const result = await app.call({
      tasks: [{ agent: 'scout', task: 'find' }],
    });
    expect(result).toMatchObject({
      isError: true,
      details: [
        { status, ...(reason !== 'error' ? { output: 'partial' } : null) },
      ],
    });
    expect(app.appendUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: 'subagent',
        provider: 'anthropic',
        model: 'test',
      }),
    );
  },
);

test('test writer accepts test paths but rejects production, escaping or symlink paths', async () => {
  await mkdir(join(cwd, 'tests'));
  await symlink(root, join(cwd, 'tests', 'link'));
  for (const file of [
    'tests/foo.ts',
    'lib/tests/test.ts',
    'src/demo.spec.ts',
  ]) {
    expect(await testTarget(cwd, file)).toBe(true);
  }
  for (const file of [
    'src/main.ts',
    '../tests/out.ts',
    'tests/link/target.ts',
    '.git/tests/example.ts',
    'tests/.GIT/config',
    'tests/.config/gh/hosts.yml',
    'tests/../src/file.ts',
  ]) {
    expect(await testTarget(cwd, file)).toBe(false);
  }
});
