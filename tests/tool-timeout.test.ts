import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import toolTimeout from '../extensions/tool-timeout.ts';
import type { OpenPrompts } from '../extensions/tool-timeout.ts';

type Handler = (event: object, ctx: ExtensionContext) => void;

function setup(idle = false, prompts: OpenPrompts = { count: 0 }) {
  const handlers = new Map<string, Handler>();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions -- test double with only the API toolTimeout uses.
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
  } as unknown as ExtensionAPI;
  const abort = vi.fn();
  const notify = vi.fn();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions -- test double with only the context toolTimeout uses.
  const ctx = {
    isIdle: () => idle,
    abort,
    hasUI: true,
    ui: { notify },
  } as unknown as ExtensionContext;
  toolTimeout(pi, 1, prompts);
  const emit = (name: string, event: object = {}) =>
    handlers.get(name)?.({ type: name, ...event }, ctx);
  return { emit, abort, notify };
}

const minute = 60_000;

describe('toolTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops the run after the limit', () => {
    const { emit, abort, notify } = setup();
    emit('tool_execution_start', { toolCallId: 'a', toolName: 'bash' });
    vi.advanceTimersByTime(minute - 1);
    expect(abort).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(abort).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('bash ran longer than 1 minutes'),
      'warning',
    );
  });

  it('cancels the timer when the tool ends', () => {
    const { emit, abort } = setup();
    emit('tool_execution_start', { toolCallId: 'a', toolName: 'bash' });
    emit('tool_execution_end', { toolCallId: 'a', toolName: 'bash' });
    vi.advanceTimersByTime(2 * minute);
    expect(abort).not.toHaveBeenCalled();
  });

  it('never times exempt tools', () => {
    const { emit, abort } = setup();
    emit('tool_execution_start', { toolCallId: 'a', toolName: 'ask_user' });
    emit('tool_execution_start', { toolCallId: 'b', toolName: 'subagent' });
    vi.advanceTimersByTime(2 * minute);
    expect(abort).not.toHaveBeenCalled();
  });

  it('waits while a prompt is open', () => {
    const { emit, abort } = setup();
    emit('tool_execution_start', { toolCallId: 'a', toolName: 'bash' });
    emit('ui_prompt_start', { kind: 'confirm' });
    vi.advanceTimersByTime(3 * minute);
    expect(abort).not.toHaveBeenCalled();
    emit('ui_prompt_end', { kind: 'confirm' });
    vi.advanceTimersByTime(minute);
    expect(abort).toHaveBeenCalledOnce();
  });

  it('waits while the parent shows a prompt for a child', () => {
    const prompts = { count: 0 };
    const parent = setup(false, prompts);
    const child = setup(false, prompts);
    child.emit('tool_execution_start', { toolCallId: 'a', toolName: 'bash' });
    parent.emit('ui_prompt_start', { kind: 'confirm' });
    vi.advanceTimersByTime(3 * minute);
    expect(child.abort).not.toHaveBeenCalled();
    parent.emit('ui_prompt_end', { kind: 'confirm' });
    vi.advanceTimersByTime(minute);
    expect(child.abort).toHaveBeenCalledOnce();
  });

  it('does nothing once the run is idle', () => {
    const { emit, abort } = setup(true);
    emit('tool_execution_start', { toolCallId: 'a', toolName: 'bash' });
    vi.advanceTimersByTime(2 * minute);
    expect(abort).not.toHaveBeenCalled();
  });
});
