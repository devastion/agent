import {
  createEventBus,
  SessionManager,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentBeforeSettleEventResult,
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  RegisteredCommand,
} from '@earendil-works/pi-coding-agent';
import type { ChildRequest } from '@devastion/lib';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import goal, { parseCriteria, parseVerdicts } from '../extensions/goal.ts';
import type { GoalLimits } from '../extensions/goal.ts';
import { createOverlay, plain } from '../lib/tests/ui/harness.ts';

afterEach(() => vi.useRealTimers());

const isRecordArray = (value: unknown): value is Array<{ content: string }> =>
  Array.isArray(value);

type Handler = (
  event: object,
  context: ExtensionContext,
) => object | void | Promise<object | void>;
type TerminalInput = Parameters<ExtensionContext['ui']['onTerminalInput']>[0];

/** Starts the extension with fake children. `replies` holds what each returns. */
function createApp(limits: GoalLimits = {}, trusted = true) {
  const handlers = new Map<string, Array<Handler>>();
  const manager = SessionManager.inMemory('/tmp');
  const overlay = createOverlay(40);
  const sendUserMessage = vi.fn();
  const notify = vi.fn();
  const setStatus = vi.fn();
  const abort = vi.fn();
  const editor = vi.fn(
    async (_title: string, text?: string): Promise<string | undefined> => text,
  );
  const replies: Array<string | Error> = ['- It works\n- Tests pass'];
  const run = vi.fn(async (request: ChildRequest, _canWrite: boolean) => {
    request.signal.throwIfAborted();
    const reply = replies.shift();
    if (reply === undefined) {
      return new Promise<never>((_resolve, reject) => {
        request.signal.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      });
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return { text: reply, outcome: 'success' as const };
  });
  let command: RegisteredCommand['handler'] | undefined;
  let press: TerminalInput | undefined;
  const api: object = {
    events: createEventBus(),
    sendUserMessage,
    on(name: string, handler: Handler) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    registerCommand(_name: string, options: { handler: typeof command }) {
      command = options.handler;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Provide only what the extension uses.
  const pi = api as ExtensionAPI;
  goal(
    pi,
    {
      run,
      verifier: async () => ({
        name: 'verifier',
        model: undefined,
        tools: ['read', 'bash'],
        prompt: '',
        canWrite: true,
      }),
    },
    limits,
  );
  const source: object = {
    cwd: `/tmp/${crypto.randomUUID()}`,
    mode: 'tui',
    hasUI: true,
    sessionManager: manager,
    isIdle: () => true,
    isProjectTrusted: () => trusted,
    hasPendingMessages: () => false,
    abort,
    ui: {
      custom: overlay.custom,
      notify,
      setStatus,
      editor,
      onTerminalInput(handler: TerminalInput) {
        press = handler;
        return () => {
          press = undefined;
        };
      },
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Provide only what the extension uses.
  const context = source as ExtensionCommandContext;
  async function emit(name: string, event: object = {}) {
    let result: object | void = undefined;
    for (const handler of handlers.get(name) ?? []) {
      result = await handler(event, context);
    }
    return result;
  }
  return {
    replies,
    run,
    editor,
    notify,
    sendUserMessage,
    abort,
    overlay,
    manager,
    emit,
    escape: () => press?.('\u001b'),
    status: () => setStatus.mock.lastCall?.[1] as unknown,
    async command(args: string) {
      await command?.(args, context);
    },
    async begin() {
      await emit('project_trust');
      await emit('session_start');
      await command?.('Ship it', context);
      await emit('agent_start');
    },
    async finish(outcome = 'completed') {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The extension returns this type.
      const result = (await emit('agent_before_settle', {
        outcome,
        continue: false,
        entries: [],
      })) as AgentBeforeSettleEventResult | undefined;
      const entries: unknown = result?.entries;
      return {
        continues: result?.continue === true,
        text: isRecordArray(entries) ? (entries.at(-1)?.content ?? '') : '',
      };
    },
  };
}

test('reads criteria from lists and drops headings and blank lines', () => {
  expect(
    parseCriteria('# Criteria\n\n- One\n* [ ] Two\n3. Three\n  Four\n2 users'),
  ).toEqual(['One', 'Two', 'Three', 'Four', '2 users']);
});

test('reads verdicts in the forms that models write', () => {
  const report = `1: fail - an early draft
Details
**1**: pass - \`npm test\` exits 0
- 2. **FAIL** — src/a.ts:3 lacks it
4) unverified: no network`;
  expect(parseVerdicts(report, 4)).toEqual([
    { result: 'pass', evidence: '`npm test` exits 0' },
    { result: 'fail', evidence: 'src/a.ts:3 lacks it' },
    { result: 'unverified', evidence: 'The verifier did not report on this.' },
    { result: 'unverified', evidence: 'no network' },
  ]);
  expect(parseVerdicts('Everything looks good.', 2)).toBeUndefined();
  expect(parseVerdicts('1: passed already', 1)).toBeUndefined();
});

test('continues until the verifier accepts every criterion', async () => {
  const app = createApp();
  await app.begin();
  expect(app.run.mock.calls[0]?.[1]).toBe(false);
  expect(app.sendUserMessage.mock.lastCall?.[0]).toContain(
    '1. It works\n2. Tests pass',
  );
  expect(app.status()).toBe('Goal 0/5');

  app.replies.push('1: pass - ran it\n2: fail - one test fails');
  const first = await app.finish();
  expect(first.continues).toBe(true);
  expect(first.text).toContain('1 of 2 criteria pass');
  expect(first.text).toContain('2. Tests pass\n   fail: one test fails');
  expect(app.run.mock.lastCall?.[1]).toBe(true);
  expect(app.status()).toBe('Goal 1/5');

  app.replies.push('1: pass\n2: pass');
  const second = await app.finish();
  expect(second.continues).toBe(false);
  expect(second.text).toContain('Goal met.');
  expect(app.status()).toBeUndefined();
  await app.finish();
  expect(app.run).toHaveBeenCalledTimes(3);
});

test('uses the criteria as the user edited them', async () => {
  const app = createApp();
  app.editor.mockResolvedValueOnce('- Only this');
  await app.begin();
  expect(app.sendUserMessage.mock.lastCall?.[0]).toContain('1. Only this\n\n');
  app.replies.push('1: pass');
  expect((await app.finish()).text).toContain('Goal met.');
});

test.each([undefined, '', ' \n# Nothing'])(
  'starts nothing when the user leaves %j',
  async (text) => {
    const app = createApp();
    app.editor.mockResolvedValueOnce(text);
    await app.begin();
    expect(app.sendUserMessage).not.toHaveBeenCalled();
    expect(await app.finish()).toEqual({ continues: false, text: '' });
  },
);

test('stops after two rounds without progress', async () => {
  const app = createApp();
  await app.begin();
  const failing = '1: pass\n2: fail';
  app.replies.push(failing, failing, failing);
  expect((await app.finish()).continues).toBe(true);
  expect((await app.finish()).continues).toBe(true);
  const last = await app.finish();
  expect(last.continues).toBe(false);
  expect(last.text).toContain('made no progress');
});

test('stops at the round limit, but accepts a goal met in the last round', async () => {
  const app = createApp({ rounds: 1 });
  await app.begin();
  app.replies.push('1: pass\n2: fail');
  expect((await app.finish()).text).toContain('limit of 1 rounds');
  const met = createApp({ rounds: 1 });
  await met.begin();
  met.replies.push('1: pass\n2: pass');
  expect((await met.finish()).text).toContain('Goal met.');
});

test('stops a run at the time limit and does not count idle time', async () => {
  vi.useFakeTimers();
  const app = createApp({ minutes: 1 });
  await app.begin();
  const turn = { continue: false, outcome: 'completed', toolResults: [{}] };
  vi.advanceTimersByTime(40_000);
  await app.emit('agent_settled');
  vi.advanceTimersByTime(3_600_000);
  await app.emit('agent_start');
  await app.emit('turn_end', turn);
  expect(app.abort).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20_000);
  await app.emit('turn_end', turn);
  expect(app.abort).toHaveBeenCalledOnce();
  expect(app.status()).toBeUndefined();
});

test('stops at the cost limit, counting only what the goal cost', async () => {
  const app = createApp({ costLimit: 1 });
  const spend = (total: number) => {
    app.manager.appendUsage('subagent', 'fixture', 'model', {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
    });
  };
  spend(5);
  await app.begin();
  app.replies.push('1: pass\n2: fail', '1: pass\n2: fail');
  expect((await app.finish()).continues).toBe(true);
  spend(1);
  expect((await app.finish()).text).toContain('cost $1.00');
});

test('keeps the goal when a check fails or is cancelled', async () => {
  const app = createApp();
  await app.begin();
  app.replies.push(new Error('Overloaded'));
  expect((await app.finish()).continues).toBe(false);
  expect(app.notify.mock.lastCall?.[0]).toContain('Overloaded');
  app.replies.push('Looks fine to me.');
  await app.finish();
  expect(app.notify.mock.lastCall?.[0]).toContain('no verdicts');
  const checking = app.finish();
  await vi.waitFor(() => expect(app.status()).toContain('Esc to cancel'));
  await vi.waitFor(() => expect(app.run).toHaveBeenCalledTimes(4));
  app.escape();
  expect((await checking).continues).toBe(false);
  expect(app.notify.mock.lastCall?.[0]).toContain('Cancelled.');
  expect(app.status()).toBe('Goal 0/5');
  // An interrupted run is not checked.
  await app.finish('aborted');
  expect(app.run).toHaveBeenCalledTimes(4);
});

test('the panel shows the goal and stops it, also during a check', async () => {
  const app = createApp();
  await app.begin();
  const checking = app.finish();
  await vi.waitFor(() => expect(app.run).toHaveBeenCalledTimes(2));
  const shown = app.command('');
  await vi.waitFor(() => expect(app.overlay.view).toBeDefined());
  expect(plain(app.overlay.view?.render(80) ?? []).join('\n')).toContain(
    '2. Tests pass',
  );
  app.overlay.view?.handleInput?.('\t');
  app.overlay.view?.render(80);
  app.overlay.view?.handleInput?.('\r');
  await shown;
  expect(await checking).toEqual({ continues: false, text: '' });
  expect(app.status()).toBeUndefined();
});

test('needs an explicitly trusted project', async () => {
  const app = createApp({}, false);
  await app.begin();
  expect(app.run).not.toHaveBeenCalled();
  expect(app.notify.mock.lastCall?.[0]).toContain('trusted');
});
