import { withGlyphs } from '@devastion/lib/ui';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionUIContext,
} from '@earendil-works/pi-coding-agent';
import { getKeybindings } from '@earendil-works/pi-tui';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import header from '../extensions/header.ts';
import statusline from '../extensions/statusline.ts';
import {
  createTui,
  glyphSets,
  plain,
  problems,
  theme,
} from '../lib/tests/ui/harness.ts';

type Header = NonNullable<Parameters<ExtensionUIContext['setHeader']>[0]>;
type Footer = NonNullable<Parameters<ExtensionUIContext['setFooter']>[0]>;

const model: NonNullable<ExtensionContext['model']> = {
  id: 'terminal-model',
  name: 'Terminal model',
  provider: 'test',
  api: 'openai-completions',
  baseUrl: 'https://example.test',
  reasoning: true,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 100,
  maxTokens: 50,
};

const usage = {
  input: 1200,
  output: 10,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 1210,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function harness(
  mode: ExtensionContext['mode'] = 'tui',
  quietStartup: boolean | 'header' = false,
) {
  const handlers = new Map<string, Array<() => void>>();
  const sessionManager = SessionManager.inMemory('/some/長いworkspace');
  const tui = createTui(24);
  const redraw = vi.spyOn(tui, 'requestRender').mockImplementation(() => {});
  const unsubscribe = vi.fn();
  const onBranchChange = vi.fn<(redraw: () => void) => () => void>(
    () => unsubscribe,
  );
  let banner: ReturnType<Header> | undefined;
  let footer: ReturnType<Footer> | undefined;
  let percent: number | null = 83;
  const getContextUsage = vi.fn(() => ({
    percent,
    tokens: percent,
    contextWindow: 100,
  }));
  const ui = {
    setHeader: (factory: Header) => {
      banner?.dispose?.();
      banner = factory(tui, theme);
    },
    setFooter: (factory: Footer) => {
      footer?.dispose?.();
      footer = factory(tui, theme, {
        getGitBranch: () => 'feature/long-支店-name',
        getExtensionStatuses: () =>
          new Map([
            ['ssh', 'remote\nconnection'],
            ['test', '\u001b[31mready\u001b[0m'],
          ]),
        getAvailableProviderCount: () => 1,
        onBranchChange,
      });
    },
  };
  const context = {
    mode,
    hasUI: mode === 'tui',
    sessionManager,
    model: { ...model },
    thinkingLevel: 'high',
    getContextUsage,
    ui,
  };
  const contextFixture: object = context;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const ctx = contextFixture as ExtensionContext;
  const commands = [{ source: 'skill' }];
  const api: object = {
    on(
      name: string,
      handler: (_event: unknown, ctx: ExtensionContext) => void,
    ) {
      const callbacks = handlers.get(name) ?? [];
      callbacks.push(() => handler({ type: name }, ctx));
      handlers.set(name, callbacks);
    },
    getSettings: () => ({ quietStartup }),
    getSessionName: () => sessionManager.getSessionName(),
    getActiveTools: () => ['read', 'edit'],
    getCommands: () => commands,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  header(api as ExtensionAPI);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  statusline(api as ExtensionAPI);

  return {
    commands,
    sessionManager,
    context,
    getContextUsage,
    redraw,
    unsubscribe,
    onBranchChange,
    setPercent: (value: number | null) => {
      percent = value;
    },
    emit(name: string) {
      for (const callback of handlers.get(name) ?? []) {
        callback();
      }
    },
    header: (width: number) => banner?.render(width) ?? [],
    footer: (width: number) => footer?.render(width) ?? [],
    footerComponent: () => footer,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('only installs the interactive UI and respects quiet startup', () => {
  const print = harness('print');
  print.emit('session_start');
  expect(print.header(80)).toEqual([]);
  expect(print.footer(80)).toEqual([]);
  const quiet = harness('tui', true);
  quiet.emit('session_start');
  expect(quiet.header(80)).toEqual([]);
  expect(quiet.footer(80)).toHaveLength(3);
  quiet.emit('session_shutdown');
});

test('counts skills discovered after session start in the header', () => {
  const app = harness();
  app.emit('session_start');
  app.commands.push({ source: 'prompt' }, { source: 'skill' });
  expect(plain(app.header(80)).join('\n')).toContain('2 skills');
  app.emit('session_shutdown');
});

test('shows no model when Pi supplies its startup placeholder', () => {
  const app = harness();
  app.context.model = {
    ...model,
    id: 'unknown',
    provider: 'unknown',
    api: 'unknown',
    reasoning: false,
  };
  app.emit('session_start');
  expect(plain(app.header(80)).join('\n')).toContain('no model');
  expect(plain(app.footer(80)).join('\n')).toContain('no model');
  app.emit('session_shutdown');
});

test('shows available startup commands and the configured interrupt key', () => {
  const keys = getKeybindings();
  const getKeys = keys.getKeys.bind(keys);
  vi.spyOn(keys, 'getKeys').mockImplementation((id) =>
    id === 'app.interrupt' ? ['ctrl+x'] : getKeys(id),
  );
  const app = harness('tui', 'header');
  app.emit('session_start');
  const wide = plain(app.header(80)).join('\n');
  expect(wide).toContain('Shortcuts');
  expect(wide).toContain('ctrl+x');
  expect(wide).toContain('/hotkeys');
  expect(wide).toContain('/settings');
  expect(wide).not.toMatch(/\/palette|\/doctor/);
  expect(plain(app.header(55)).join('\n')).not.toContain('Shortcuts');
  expect(app.header(31)).toHaveLength(2);
  app.emit('session_shutdown');
});

test('keeps resumed activity and updates the header after a rename', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-02T03:04:00Z'));
  const app = harness();
  app.sessionManager.appendMessage({
    role: 'user',
    content: 'hello',
    timestamp: Date.now(),
  });
  vi.advanceTimersByTime(180_000);
  app.emit('session_start');
  expect(plain(app.header(80)).join('\n')).toContain(
    '1 message · last active 3m ago',
  );
  app.sessionManager.appendSessionInfo('Project notes');
  app.emit('session_info_changed');
  expect(app.redraw).toHaveBeenCalledOnce();
  expect(plain(app.header(80)).join('\n')).toContain('Project notes');
  app.emit('session_shutdown');
});

test.for(glyphSets)('keeps every %s row within the terminal width', (set) => {
  withGlyphs(set, () => {
    const app = harness();
    app.context.model.id = '模型-terminal-model-with-a-long-name';
    app.emit('session_start');
    expect(app.header(0)).toEqual([]);
    expect(app.footer(0)).toEqual([]);
    for (const width of [1, 2, 3, 10, 20, 31, 32, 52, 53, 55, 56, 80, 120]) {
      expect(
        problems([...app.header(width), ...app.footer(width)], width),
      ).toEqual([]);
    }
    const compact = plain(app.footer(20)).join('\n');
    expect(compact).toContain('長');
    expect(compact).toContain('ame');
    expect(plain(app.footer(80)).at(-1)).toContain('ready');
    app.emit('session_shutdown');
  });
});

test('updates footer usage for model changes, compaction, and branch navigation', () => {
  withGlyphs('ascii', () => {
    const app = harness();
    const first = app.sessionManager.appendMessage({
      role: 'user',
      content: 'first',
      timestamp: 0,
    });
    app.sessionManager.appendMessage({
      role: 'user',
      content: 'second',
      timestamp: 0,
    });
    app.sessionManager.appendUsage('test', 'test', 'terminal-model', usage);
    app.emit('session_start');
    const footer = () => plain(app.footer(80)).join('\n');
    expect(footer()).toContain('83.0%');
    expect(footer()).toContain('in 1.2K');
    expect(footer()).toContain('turns 2');
    footer();
    expect(app.getContextUsage).toHaveBeenCalledOnce();
    app.setPercent(120);
    app.context.model = { ...model, id: 'new-model' };
    app.emit('model_select');
    expect(footer()).toContain('new-model');
    expect(footer()).toContain('120.0%');
    app.setPercent(null);
    app.sessionManager.appendCompaction('summary', first, 100);
    app.emit('session_compact');
    expect(footer()).toContain('ctx ?');
    app.sessionManager.branch(first);
    app.emit('session_tree');
    expect(footer()).toContain('turns 1');
    expect(footer()).toContain('in 1.2K');
    app.emit('session_shutdown');
  });
});

test('shows only the latest successful route on the selected branch', () => {
  const app = harness();
  app.context.model = {
    ...model,
    id: 'virtual-model',
    api: 'pi-virtual',
    provider: 'router',
  };
  const user = app.sessionManager.appendMessage({
    role: 'user',
    content: 'hello',
    timestamp: 0,
  });
  app.sessionManager.appendMessage({
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'test',
    model: 'physical-model',
    stopReason: 'stop',
    timestamp: 0,
    usage,
  });
  app.sessionManager.appendMessage({
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'test',
    model: 'failed-model',
    stopReason: 'error',
    timestamp: 0,
    usage,
  });
  app.emit('session_start');
  const footer = () => plain(app.footer(100)).join('\n');
  expect(footer()).toContain('physical-model');
  expect(footer()).not.toContain('failed-model');
  app.sessionManager.appendModelChange('router', 'next-virtual');
  app.context.model = { ...app.context.model, id: 'next-virtual' };
  app.emit('model_select');
  expect(footer()).not.toContain('physical-model');
  app.sessionManager.appendMessage({
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'test',
    model: 'next-physical',
    stopReason: 'stop',
    timestamp: 1,
    usage,
  });
  app.emit('session_tree');
  expect(footer()).toContain('next-physical');
  app.sessionManager.branch(user);
  app.emit('session_tree');
  expect(footer()).not.toContain('physical-model');
  app.emit('session_shutdown');
});

test('cleans up the footer timer and branch listener on replacement and shutdown', () => {
  vi.useFakeTimers();
  const app = harness();
  app.emit('session_start');
  const first = app.footerComponent();
  app.onBranchChange.mock.calls[0]?.[0]();
  expect(app.redraw).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60_000);
  expect(app.redraw).toHaveBeenCalledTimes(2);
  app.emit('session_start');
  expect(app.unsubscribe).toHaveBeenCalledOnce();
  first?.dispose?.();
  expect(vi.getTimerCount()).toBe(1);
  app.emit('session_shutdown');
  app.footerComponent()?.dispose?.();
  expect(app.unsubscribe).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
