import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAgentSession,
  createExtensionRuntime,
  ModelRegistry,
  ModelRuntime,
  ProjectTrustStore,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentSession,
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import subagents from '../../extensions/subagents/index.ts';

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
}: {
  trusted?: boolean;
  trustEvent?: boolean;
  blockImages?: boolean;
  options?: Parameters<typeof subagents>[2];
} = {}) {
  let tool: ToolDefinition | undefined;
  let shutdown: (() => void) | undefined;
  let start: ((event: object, context: ExtensionContext) => void) | undefined;
  let decide: (() => void) | undefined;
  const api = {
    on: (
      name: string,
      handler: (event: object, context: ExtensionContext) => void,
    ) => {
      if (name === 'session_shutdown') {
        shutdown = () => handler({}, context);
      } else if (name === 'session_start') {
        start = handler;
      } else if (name === 'project_trust') {
        decide = () => handler({}, context);
      }
    },
    getSettings: () => ({ images: { blockImages } }),
    registerTool: (value: ToolDefinition) => {
      tool = value;
    },
  };
  const registry = new ModelRegistry(runtime);
  vi.spyOn(registry, 'find').mockImplementation((provider, id) =>
    provider === otherModel.provider && id === otherModel.id
      ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The tests only use the model ID and provider.
        (otherModel as NonNullable<ExtensionContext['model']>)
      : undefined,
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the context methods used by delegation.
  const context = {
    cwd,
    model: parentModel,
    thinkingLevel: 'high',
    isProjectTrusted: () => trusted,
    modelRegistry: registry,
  } as ExtensionToolContext;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub the registration methods used by the extension.
  subagents(api as ExtensionAPI, undefined, options);
  if (!tool || !shutdown || !start || !decide) {
    throw new Error('Subagent tool registration failed.');
  }
  if (trustEvent) {
    decide();
  }
  start({}, context);
  const registered = tool;
  const updates = vi.fn();
  return {
    shutdown,
    updates,
    parameters: registered.parameters,
    call: (args: object, signal?: AbortSignal) =>
      registered.execute('test', args, signal, updates, context),
  };
}

function stubChildren(run: (task: string) => Promise<string>) {
  const children: Array<{ dispose: () => void; abort: () => void }> = [];
  create.mockImplementation(async (options) => {
    const finished = Promise.withResolvers<string>();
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
      subscribe: () => vi.fn(),
      prompt: async (task: string) => {
        void run(task).then(finished.resolve, finished.reject);
        messages = [
          {
            role: 'assistant',
            content: [{ type: 'text', text: await finished.promise }],
            api: 'anthropic-messages',
            provider: 'anthropic',
            model: 'test',
            stopReason: 'stop',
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

test('lists the shipped roles in an empty profile without a model request', async () => {
  const result = await harness().call({});
  expect(result.content).toEqual([
    {
      type: 'text',
      text: [
        '- implementer (read, grep, find, ls, edit, write): Makes focused code edits within the assigned scope.',
        '- reviewer (read, grep, find, ls): Reviews proposed changes for correctness, regressions, and missing tests.',
        '- scout (read, grep, find, ls): Traces code and reports relevant files, entry points, and open questions.',
      ].join('\n'),
    },
  ]);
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
    'Traces code and reports',
  );
  expect(create).not.toHaveBeenCalled();
});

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
      trusted ? 'Workspace scout' : 'Traces code and reports',
    );
    expect(listing).not.toContain(
      trusted ? 'Traces code and reports' : 'Workspace scout',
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
    model: { id: parentModel.id },
    thinkingLevel: 'high',
    tools: ['read', 'grep', 'find', 'ls'],
  });
  expect(second).toMatchObject({
    cwd,
    model: { id: otherModel.id },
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
