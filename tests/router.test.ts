import type {
  ExtensionContext,
  ModelRouteRequest,
} from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import { routeRequest } from '../extensions/router.ts';
import type { RouterState } from '../extensions/router.ts';
import { childPrompt, localAgent } from './harness/agent-cli.ts';

type Request = ModelRouteRequest<RouterState>;

const models = { plan: 'strong/vendor/large', build: 'cheap/small' };

function route(
  request: Pick<Request, 'reason' | 'state'> & { messages?: Array<object> },
) {
  const input: object = { thinkingLevel: 'high', messages: [], ...request };
  const context: object = {
    modelRegistry: {
      find: (provider: string, id: string) => ({ provider, id }),
    },
  };
  const result = routeRequest(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Provide only what the router reads.
    input as Request,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Provide only what the router reads.
    context as ExtensionContext,
    models,
  );
  return { ...result, model: `${result.model.provider}/${result.model.id}` };
}

const assistant = { role: 'assistant' };
const result = (toolName: string, isError = false) => ({
  role: 'toolResult',
  toolName,
  isError,
});
const plan = { phase: 'plan' } as const;
const build = { phase: 'build' } as const;

test('starts by planning and keeps the selected thinking level', () => {
  expect(route({ reason: 'user' })).toEqual({
    model: models.plan,
    thinkingLevel: 'high',
    state: plan,
  });
  // Edits from before the router was selected do not count.
  expect(
    route({ reason: 'user', messages: [assistant, result('edit')] }).model,
  ).toBe(models.plan);
});

test.each<[string, Request['reason'], Array<object>, keyof typeof models]>([
  ['a read', 'continuation', [assistant, result('read')], 'plan'],
  ['a failed edit', 'continuation', [assistant, result('edit', true)], 'plan'],
  ['an edit', 'continuation', [assistant, result('edit')], 'build'],
  ['a write', 'continuation', [assistant, result('write')], 'build'],
  [
    'an edit and a steering message',
    'user',
    [assistant, result('edit'), { role: 'user' }],
    'build',
  ],
  ['a retry of the plan', 'retry', [assistant, result('read')], 'plan'],
])('after %s', (_name, reason, messages, phase) => {
  const routed = route({ reason, messages, state: plan });
  expect(routed.model).toBe(models[phase]);
  expect(routed.state).toEqual({ phase });
});

test('stays on the build model without storing its state again', () => {
  const routed = route({ reason: 'user', state: build });
  expect(routed.model).toBe(models.build);
  expect(routed.state).toBe(build);
  expect(route({ reason: 'direct' }).model).toBe(models.build);
});

test('the CLI plans, edits and then builds, and subagents use the build model', async () => {
  const used: Array<string> = [];
  await using agent = await localAgent((messages, _tools, model) => {
    const isChild = JSON.stringify(messages.at(-1)).includes(childPrompt);
    used.push(`${isChild ? 'child ' : ''}${String(model)}`);
    if (isChild) {
      return undefined;
    }
    return [
      {
        name: 'subagent',
        input: { tasks: [{ agent: 'scout', task: childPrompt }] },
      },
      { name: 'write', input: { path: 'new.txt', content: 'new' } },
      { name: 'read', input: { path: 'new.txt' } },
    ][used.filter((name) => !name.startsWith('child')).length - 1];
  });
  await agent.run(['--provider', 'agent', '--model', 'auto'], {
    AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
      router: { plan: 'fixture/fixture-model', build: 'fixture/build-model' },
    }),
  });
  expect(used).toEqual([
    'fixture-model',
    'child build-model',
    'fixture-model',
    'build-model',
    'build-model',
  ]);
}, 30_000);
