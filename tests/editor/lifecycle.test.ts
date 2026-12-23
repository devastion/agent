import { setImmediate as settleViews } from 'node:timers/promises';
import {
  createEventBus,
  getSelectListTheme,
  UserMessageComponent,
} from '@earendil-works/pi-coding-agent';
import type {
  CustomEditor,
  ExtensionAPI,
  ExtensionContext,
  ExtensionUIContext,
  KeybindingsManager as AppKeybindings,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';
import {
  Editor,
  KeybindingsManager,
  stripTerminalSequences,
  visibleWidth,
  TUI_KEYBINDINGS,
  TuiAltScreen,
  TuiMainScreen,
} from '@earendil-works/pi-tui';
import type { Component, TUI } from '@earendil-works/pi-tui';
import { expect, test, vi } from 'vite-plus/test';
import editor from '../../extensions/editor/index.ts';
import { installLiveCells } from '../../extensions/editor/live-cells.ts';
import { theme } from '../../lib/tests/ui/harness.ts';
import { terminal } from '../harness/vim.ts';

vi.mock(import('../../extensions/editor/live-cells.ts'), { spy: true });

function entry(id: string, text: string, timestamp: number): SessionEntry {
  return {
    id,
    parentId: null,
    type: 'message',
    timestamp: new Date(timestamp).toISOString(),
    message: { role: 'user', content: text, timestamp },
  };
}

function session(
  text: string,
  mode: ExtensionContext['mode'] = 'tui',
  between: Array<SessionEntry> = [],
) {
  const handlers = new Map<
    string,
    Array<(event: unknown, ctx: ExtensionContext) => void | Promise<void>>
  >();
  const on = (
    name: string,
    handler: (event: unknown, ctx: ExtensionContext) => void | Promise<void>,
  ) => {
    const list = handlers.get(name) ?? [];
    list.push(handler);
    handlers.set(name, list);
  };
  const events = createEventBus();
  let openCommand: (() => Promise<void>) | undefined;
  const api: object = {
    on,
    events,
    registerCommand: (
      _name: string,
      command: Parameters<ExtensionAPI['registerCommand']>[1],
    ) => {
      openCommand = async () => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The reader uses only ExtensionContext members.
        await command.handler('', ctx as Parameters<typeof command.handler>[1]);
      };
    },
    getSettings: () => ({}),
  };
  const regular = new TuiMainScreen(terminal);
  const fullscreen = new TuiAltScreen(terminal);
  regular.requestRender = () => undefined;
  fullscreen.requestRender = () => undefined;
  fullscreen.scrollToTop = vi.fn();
  let renderer: TUI = fullscreen;
  const tui = new Proxy(regular, {
    has: (_target, key) => key in renderer,
    get: (_target, key: keyof TUI) => {
      const value = renderer[key];
      return typeof value === 'function' ? value.bind(renderer) : value;
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Adds the app binding used in the test.
  const keybindings = new KeybindingsManager({
    ...TUI_KEYBINDINGS,
    'app.clear': { defaultKeys: 'ctrl+c' },
  }) as AppKeybindings;
  let factory: ReturnType<ExtensionUIContext['getEditorComponent']>;
  let host: ReturnType<NonNullable<typeof factory>>;
  let view: Component | undefined;
  let overlaps = 0;
  let opened = 0;
  const branch = [
    entry('first', 'first prompt', 1),
    ...between,
    entry('last', 'last prompt', 2),
  ];
  const ui = {
    getEditorText: () => host?.getText() ?? text,
    setEditorText: (value: string) => {
      text = value;
      host?.setText(value);
    },
    notify: vi.fn(),
    getEditorComponent: () => factory,
    setEditorComponent: (next) => {
      factory = next;
      if (next) {
        host = next(
          tui,
          { borderColor: (value) => value, selectList: getSelectListTheme() },
          keybindings,
        );
        host.setText(text);
        tui.setFocus(host);
      }
    },
    custom: <T>(
      create: (
        tui: TUI,
        colors: typeof theme,
        keys: AppKeybindings,
        done: (result: T) => void,
      ) => Component | Promise<Component>,
      options?: Parameters<ExtensionUIContext['custom']>[1],
    ) =>
      new Promise<T>((resolve, reject) => {
        let closed = false;
        const settings = options?.overlayOptions;
        const captures = !(
          typeof settings === 'function' ? settings() : settings
        )?.nonCapturing;
        void Promise.resolve(
          create(tui, theme, keybindings, (result) => {
            if (closed) {
              return;
            }
            closed = true;
            view = undefined;
            if (captures) {
              tui.setFocus(host);
            }
            resolve(result);
          }),
        ).then((component) => {
          if (closed) {
            return;
          }
          if (view) {
            overlaps++;
          }
          opened++;
          view = component;
          if (captures) {
            tui.setFocus(component);
          }
          view.render(75);
        }, reject);
      }),
    theme,
  } satisfies Partial<ExtensionUIContext>;
  let running = false;
  const abort = vi.fn(() => {
    running = false;
  });
  const context: object = {
    cwd: process.cwd(),
    mode,
    hasUI: mode === 'tui',
    ui,
    isIdle: () => !running,
    abort,
    sessionManager: { getBranch: () => branch },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const ctx = context as ExtensionContext;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  editor(api as ExtensionAPI);
  function emit(name: string, event?: unknown) {
    return Promise.all(
      (handlers.get(name) ?? []).map((handler) => handler(event, ctx)),
    );
  }
  void emit('session_start');
  return {
    ui,
    emit,
    abort,
    scrollToTop: fullscreen.scrollToTop,
    switchRenderer: (useFullscreen: boolean) => {
      renderer = useFullscreen ? fullscreen : regular;
    },
    beginTurn: () => {
      running = true;
    },
    host: () => host,
    view: () => view,
    screen: (width = 75) =>
      stripTerminalSequences(view?.render(width).join('\n') ?? ''),
    opened: () => opened,
    overlaps: () => overlaps,
    open: () => openCommand?.(),
  };
}

const toolCell = {
  kind: 'tool' as const,
  start: 0,
  end: 6,
  text: 'failed',
  block: {
    id: 'tool:1',
    label: 'Tool: example',
    text: 'failed',
    foldable: true,
    tool: { name: 'example', error: true, command: 'echo hello' },
  },
};

test('live-cell insertion preserves a draft that already has content', async () => {
  const { ui, emit } = session('keep my draft');
  try {
    const options = vi.mocked(installLiveCells).mock.lastCall?.[0];
    expect(options).toBeDefined();
    options?.run(toolCell, '?', vi.fn());
    expect(ui.getEditorText()).toBe('keep my draft');
    expect(ui.notify).toHaveBeenCalledWith(
      'Clear or stash the draft first.',
      'warning',
    );
  } finally {
    await emit('session_shutdown');
  }
});

test('only explicit preparation can put a shell command in an empty prompt', async () => {
  const { ui, emit, host } = session('');
  try {
    host().handleInput('\u001b[200~  ! echo hello\u001b[201~');
    expect(ui.getEditorText()).toBe('');
    const actions = vi.mocked(installLiveCells).mock.lastCall?.[0];
    actions?.run(toolCell, 'R', vi.fn());
    expect(ui.getEditorText()).toBe('!! echo hello');
  } finally {
    await emit('session_shutdown');
  }
});

test('repeat rechecks shell-command protection after a bracketed paste', async () => {
  const { ui, emit, host } = session('ab');
  try {
    host().handleInput('\u001b[200~! echo hello \u001b[201~');
    host().handleInput('\u001b');
    host().handleInput('0');
    host().handleInput('.');
    expect(ui.getEditorText()).toBe('ab! echo hello ');
    expect(ui.notify).toHaveBeenCalledWith(
      expect.stringContaining('shell preparation'),
      'warning',
    );
  } finally {
    await emit('session_shutdown');
  }
});

test.each(['/', '?'])(
  'pasting during %s search leaves the draft unchanged',
  async (direction) => {
    const { ui, emit, host } = session('one needle two');
    try {
      host().handleInput('\u001b');
      host().handleInput(direction);
      host().handleInput('\u001b[200~needle\u001b[201~');
      host().handleInput('\u001b[200~');
      host().handleInput('more');
      host().handleInput('\u001b[201~');
      expect(ui.getEditorText()).toBe('one needle two');
      expect(host().render(80).at(-1)).toContain(direction);
      for (const key of ['n', 'e', 'e', 'd', 'l', 'e', '\r', 'x']) {
        host().handleInput(key);
      }
      expect(ui.getEditorText()).toBe('one eedle two');
    } finally {
      await emit('session_shutdown');
    }
  },
);

test.each(['! echo hello', '!! echo hello'])(
  'keeps an unrestorable shell draft in the prompt',
  async (value) => {
    const { ui, emit, host } = session(value);
    try {
      for (const key of ['\u001b', ' ', 's']) {
        host().handleInput(key);
      }
      expect(ui.getEditorText()).toBe(value);
      expect(ui.notify).toHaveBeenCalledWith(
        'Shell commands cannot be stashed. The draft was kept.',
        'warning',
      );
    } finally {
      await emit('session_shutdown');
    }
  },
);

test('rejects a reader put after the prompt changes', async () => {
  const { ui, emit, view, open } = session('');
  try {
    const result = open();
    await Promise.resolve();
    view()?.handleInput?.('y');
    view()?.handleInput?.('y');
    ui.setEditorText('new draft');
    view()?.handleInput?.('p');
    await result;
    expect(ui.getEditorText()).toBe('new draft');
    expect(ui.notify).toHaveBeenCalledWith(
      'The prompt changed; the yank was not inserted.',
      'warning',
    );
  } finally {
    await emit('session_shutdown');
  }
});

test('switches reader history per leaf and removes the reader and live hooks on shutdown', async () => {
  const originalRender = UserMessageComponent.prototype.render;
  const { ui, emit, view, open } = session('');
  try {
    const first = open();
    await Promise.resolve();
    for (const key of ['g', 'g', 'm', 'a', 'G']) {
      view()?.handleInput?.(key);
    }
    await emit('session_tree', { oldLeafId: 'last', newLeafId: 'other' });
    await first;
    expect(view()).toBeUndefined();
    const other = open();
    await Promise.resolve();
    view()?.handleInput?.('`');
    view()?.handleInput?.('a');
    expect(view()).toHaveProperty('anchor.id', 'last');
    await emit('session_tree', { oldLeafId: 'other', newLeafId: 'last' });
    await other;
    const returned = open();
    await Promise.resolve();
    view()?.handleInput?.('`');
    view()?.handleInput?.('a');
    expect(view()).toHaveProperty('anchor.id', 'first');
    await emit('session_shutdown');
    await returned;
    expect(view()).toBeUndefined();
    expect(UserMessageComponent.prototype.render).toBe(originalRender);
    expect(ui.getEditorComponent()).toBeUndefined();
  } finally {
    await emit('session_shutdown');
  }
});

test('leaves an incompatible editor usable and restores its factory', async () => {
  const { ui, emit, host } = session('original');
  ui.setEditorComponent((tui, editorTheme) => new Editor(tui, editorTheme));
  const incompatible = ui.getEditorComponent();
  try {
    await emit('session_start');
    const nativeEditor = host();
    expect(nativeEditor).toBeInstanceOf(Editor);
    expect(ui.getEditorText()).toBe('original');
    expect(ui.notify).toHaveBeenCalledExactlyOnceWith(
      'Vim prompt is unavailable with this editor.',
      'warning',
    );
    nativeEditor.handleInput('x');
    expect(ui.getEditorText()).toBe('originalx');
    ui.setEditorComponent(incompatible);
    expect(ui.notify).toHaveBeenCalledExactlyOnceWith(
      'Vim prompt is unavailable with this editor.',
      'warning',
    );
  } finally {
    await emit('session_shutdown');
  }
  expect(ui.getEditorComponent()).toBe(incompatible);
});

test('leaves a non-interactive editor alone', async () => {
  const { ui, emit, open } = session('original', 'print');
  expect(ui.getEditorComponent()).toBeUndefined();
  expect(open()).toBeUndefined();
  await emit('session_shutdown');
});

test('Ctrl+C aborts a running turn and delegates to the prompt when idle', async () => {
  const { abort, beginTurn, emit, host, view, open } = session('');
  const handler = vi.fn();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The factory creates a CustomEditor in this fixture.
  const prompt = host() as CustomEditor;
  prompt.onAction('app.clear', handler);
  try {
    const result = open();
    await Promise.resolve();
    beginTurn();
    view()?.handleInput?.('\u0003');
    expect(abort).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
    expect(view()).toBeDefined();
    view()?.handleInput?.('\u0003');
    expect(handler).toHaveBeenCalledOnce();
    view()?.handleInput?.('q');
    await result;
  } finally {
    await emit('session_shutdown');
  }
});

test('expands a large NORMAL-mode paste before the following edit and undo', async () => {
  const { ui, emit, host } = session('prefix suffix');
  const prompt = host();
  const payload = 'X'.repeat(1200);
  try {
    for (const key of ['\u001b', '0', 'w']) {
      prompt.handleInput(key);
    }
    prompt.handleInput(`\u001b[200~${payload}\u001b[201~x`);
    expect(ui.getEditorText()).toBe(`prefix ${payload}uffix`);
    prompt.handleInput('u');
    expect(ui.getEditorText()).toBe(`prefix ${payload}suffix`);
    prompt.handleInput('u');
    expect(ui.getEditorText()).toBe('prefix suffix');
  } finally {
    await emit('session_shutdown');
  }
});

test('uses the active renderer for scroll shortcuts and live cells', async () => {
  const { ui, emit, host, switchRenderer, scrollToTop } = session('');
  try {
    const actions = vi.mocked(installLiveCells).mock.lastCall?.[0];
    expect(actions?.enabled()).toBe(true);
    host().handleInput('\u001b');
    for (const key of ['z', 't']) {
      host().handleInput(key);
    }
    expect(scrollToTop).toHaveBeenCalledOnce();
    switchRenderer(false);
    expect(actions?.enabled()).toBe(false);
    actions?.run(toolCell, '?', vi.fn());
    expect(ui.getEditorText()).toBe('');
    for (const key of ['z', 't']) {
      host().handleInput(key);
    }
    expect(ui.notify).toHaveBeenCalledWith(
      'Transcript scrolling requires fullscreen mode.',
      'info',
    );
    switchRenderer(true);
    expect(actions?.enabled()).toBe(true);
    for (const key of ['z', 't']) {
      host().handleInput(key);
    }
    expect(scrollToTop).toHaveBeenCalledTimes(2);
  } finally {
    await emit('session_shutdown');
  }
});

test('Space a invokes the native paste callback', async () => {
  const { emit, host } = session('');
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The factory creates a CustomEditor in this fixture.
    const prompt = host() as CustomEditor;
    const paste = vi.fn();
    prompt.onPasteImage = paste;
    for (const key of ['\u001b', ' ', 'a']) {
      prompt.handleInput(key);
    }
    expect(paste).toHaveBeenCalledOnce();
  } finally {
    await emit('session_shutdown');
  }
});

function toolEntry(id: string, isError: boolean): SessionEntry {
  return {
    id,
    parentId: null,
    type: 'message',
    timestamp: new Date(1).toISOString(),
    message: {
      role: 'toolResult',
      toolCallId: id,
      toolName: 'example',
      content: [{ type: 'text', text: id }],
      isError,
      timestamp: 1,
    },
  };
}

test('prompt and reader jumps find tool results inside a folded group', async () => {
  const { emit, host, view } = session('', 'tui', [
    toolEntry('failed', true),
    toolEntry('succeeded', false),
  ]);
  try {
    for (const key of ['\u001b', 'g', 'r']) {
      host().handleInput(key);
    }
    await Promise.resolve();
    view()?.handleInput?.('[');
    view()?.handleInput?.('t');
    expect(view()).toHaveProperty('anchor.id', 'tool:succeeded');
    view()?.handleInput?.('q');
    await Promise.resolve();
    for (const key of ['[', 'e']) {
      host().handleInput(key);
    }
    await Promise.resolve();
    expect(view()).toHaveProperty('anchor.id', 'tool:failed');
  } finally {
    await emit('session_shutdown');
  }
});

test.each([true, false])(
  'restores shared live hooks when the first session closes first (%s)',
  async (firstClosesFirst) => {
    const proto = UserMessageComponent.prototype;
    const before = Object.getOwnPropertyDescriptors(proto);
    const a = session('one');
    const installed = proto.render;
    const b = session('two');
    const [first, second] = firstClosesFirst ? [a, b] : [b, a];
    try {
      expect(installed).not.toBe(before.render.value);
      expect(proto.render).toBe(installed);
      await first.emit('session_shutdown');
      await first.emit('session_shutdown');
      expect(proto.render).toBe(installed);
    } finally {
      await second.emit('session_shutdown');
      await first.emit('session_shutdown');
    }
    expect(Object.getOwnPropertyDescriptors(proto)).toEqual(before);
  },
);

function sendKeys(target: Component | undefined, keys: string) {
  expect(target).toBeDefined();
  for (const key of keys) {
    target?.handleInput?.(key);
  }
}

test('the delayed hint leaves focus in the prompt and cancels pending input', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const agent = session('draft');
  try {
    sendKeys(agent.host(), '\u001bg');
    await vi.advanceTimersByTimeAsync(349);
    expect(agent.view()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(agent.screen()).toContain('Latest error');
    expect(agent.screen()).not.toContain('Browse transcript cells');
    expect(agent.host()).toHaveProperty('focused', true);
    sendKeys(agent.host(), '\u001b');
    expect(agent.view()).toBeUndefined();
    sendKeys(agent.host(), 'g\u001b');
    await vi.advanceTimersByTimeAsync(350);
    expect(agent.opened()).toBe(1);
    sendKeys(agent.host(), ' ');
    await vi.advanceTimersByTimeAsync(350);
    expect(agent.screen()).toContain('Find a shortcut');
    sendKeys(agent.host(), '?');
    await settleViews();
    expect(agent.screen()).toContain('Shortcuts');
    expect(agent.host()).toHaveProperty('focused', false);
    expect(agent.overlaps()).toBe(0);
    sendKeys(agent.view(), '\u001b');
    await settleViews();
    expect(agent.host()).toHaveProperty('focused', true);
    expect(agent.ui.getEditorText()).toBe('draft');
  } finally {
    await agent.emit('session_shutdown');
    vi.useRealTimers();
  }
});

test.each(['direct', 'delayed', 'search'])(
  'latest error opens once via %s',
  async (route) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const agent = session('draft', 'tui', [
      toolEntry('older', true),
      toolEntry('newer', true),
      toolEntry('success', false),
    ]);
    try {
      sendKeys(agent.host(), '\u001b');
      if (route === 'search') {
        sendKeys(agent.host(), ' ?');
        await settleViews();
        sendKeys(agent.view(), 'error');
        expect(agent.screen()).toContain('Latest error');
        expect(agent.screen()).toContain('Previous error');
        sendKeys(agent.view(), '\r');
      } else {
        sendKeys(agent.host(), 'g');
        if (route === 'delayed') {
          await vi.advanceTimersByTimeAsync(350);
        }
        sendKeys(agent.host(), 'e');
      }
      await settleViews();
      await vi.advanceTimersByTimeAsync(500);
      expect(agent.view()).toHaveProperty('anchor.id', 'tool:newer');
      expect(agent.opened()).toBe(route === 'direct' ? 1 : 2);
      expect(agent.overlaps()).toBe(0);
      expect(agent.ui.getEditorText()).toBe('draft');
    } finally {
      await agent.emit('session_shutdown');
      vi.useRealTimers();
    }
  },
);

test('filtering uses literal letters, respects key case and leaves unavailable actions in the picker', async () => {
  const agent = session('draft');
  try {
    sendKeys(agent.host(), '\u001b ?');
    await settleViews();
    const picker = agent.view();
    sendKeys(picker, 'gA');
    expect(agent.screen()).toContain('Reader only');
    sendKeys(picker, '\r');
    expect(agent.view()).toBe(picker);
    sendKeys(picker, '\u007f\u007fjkzzzz');
    expect(agent.screen()).toContain('No matching shortcuts');
    sendKeys(picker, '\r');
    expect(agent.view()).toBe(picker);
    sendKeys(picker, '\u001b');
    await settleViews();
    sendKeys(agent.host(), ' ?');
    await settleViews();
    sendKeys(agent.view(), 'space S');
    expect(agent.screen()).toContain('Clear or stash');
    sendKeys(agent.view(), '\u007fs');
    expect(agent.screen()).toContain('Stash draft');
    expect(agent.screen()).not.toContain('Restore stash');
    sendKeys(agent.view(), '\u001b');
    expect(agent.ui.getEditorText()).toBe('draft');
  } finally {
    await agent.emit('session_shutdown');
  }
});

test('searching for a draft action shares undo with direct editing', async () => {
  const agent = session('keep me');
  try {
    sendKeys(agent.host(), '\u001b ?');
    await settleViews();
    sendKeys(agent.view(), 'CLEAR DRAFT');
    for (const width of [22, 44, 80, 120]) {
      const lines = agent.view()?.render(width) ?? [];
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
    sendKeys(agent.view(), '\r');
    await settleViews();
    expect(agent.ui.getEditorText()).toBe('');
    sendKeys(agent.host(), 'u');
    expect(agent.ui.getEditorText()).toBe('keep me');
  } finally {
    await agent.emit('session_shutdown');
  }
});

test('a session branch change invalidates a selected action before dispatch', async () => {
  const agent = session('draft');
  try {
    sendKeys(agent.host(), '\u001b ?');
    await settleViews();
    sendKeys(agent.view(), 'Space d\r');
    await agent.emit('session_tree', { oldLeafId: 'one', newLeafId: 'two' });
    await settleViews();
    expect(agent.view()).toBeUndefined();
    expect(agent.ui.getEditorText()).toBe('draft');
    sendKeys(agent.host(), ' ?');
    await settleViews();
    expect(agent.view()).toBeDefined();
    await agent.emit('session_shutdown');
    expect(agent.view()).toBeUndefined();
  } finally {
    await agent.emit('session_shutdown');
  }
});

test('search navigation reaches the selected jump and preserves the no-match notice', async () => {
  const agent = session('draft');
  try {
    sendKeys(agent.host(), '\u001b ?');
    await settleViews();
    sendKeys(agent.view(), 'error');
    agent.view()?.handleInput?.('\u001b[B');
    expect(agent.screen()).toContain('2 / 3');
    agent.view()?.handleInput?.('\u001b[A');
    expect(agent.screen()).toContain('1 / 3');
    sendKeys(agent.view(), '\r');
    await settleViews();
    expect(agent.ui.notify).toHaveBeenCalledWith(
      'No matching message in this branch.',
      'info',
    );
    expect(agent.ui.getEditorText()).toBe('draft');
  } finally {
    await agent.emit('session_shutdown');
  }
});

test('a pending hint cannot open after a branch change or editor replacement', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const agent = session('draft');
  try {
    sendKeys(agent.host(), '\u001bg');
    await agent.emit('session_tree', { oldLeafId: 'one', newLeafId: 'two' });
    await vi.advanceTimersByTimeAsync(400);
    expect(agent.opened()).toBe(0);
    sendKeys(agent.host(), ' ');
    await agent.emit('session_start');
    await vi.advanceTimersByTimeAsync(400);
    expect(agent.opened()).toBe(0);
    sendKeys(agent.host(), '\u001bg');
    await vi.advanceTimersByTimeAsync(400);
    expect(agent.opened()).toBe(1);
    await agent.emit('session_shutdown');
    expect(agent.view()).toBeUndefined();
  } finally {
    await agent.emit('session_shutdown');
    vi.useRealTimers();
  }
});
