import type {
  ExtensionContext,
  ExtensionUIContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type {
  Component,
  KeybindingsManager,
  OverlayAnchor,
  TuiMouseEvent,
  TuiMouseEventResult,
  TUI,
  OverlayOptions,
} from '@earendil-works/pi-tui';

import { overlayRows } from './scroll-window.ts';

const margin = 1;

const noop = () => undefined;

type CustomOptions = NonNullable<Parameters<ExtensionUIContext['custom']>[1]>;

export interface OverlayHost {
  readonly mode: ExtensionContext['mode'];
  readonly ui: {
    custom<T>(
      factory: (
        tui: TUI,
        theme: Theme,
        keybindings: KeybindingsManager,
        done: (result: T) => void,
      ) => Component | Promise<Component>,
      options?: CustomOptions,
    ): Promise<T>;
    notify(message: string, type?: 'info' | 'warning' | 'error'): void;
  };
}

export interface OverlaySize {
  width: number | `${number}%`;

  height: number;
  anchor: OverlayAnchor;
}

export const overlaySizes = {
  dialog: { width: '70%', height: 75, anchor: 'center' },

  prompt: { width: '70%', height: 40, anchor: 'center' },

  viewer: { width: '90%', height: 85, anchor: 'center' },

  picker: { width: '90%', height: 75, anchor: 'top-center' },
} as const satisfies Record<string, OverlaySize>;

export interface OverlayEnv {
  theme: Theme;
  tui: TUI;
  keys: KeybindingsManager;

  rows: () => number;
  terminal: () => { columns: number; rows: number };
  redraw: () => void;
}

export type OverlayView = Component & {
  focused?: boolean;
  capturesViewportInput?: boolean;
  dispose?(): void;
};

export interface OverlayOptionsFor<T> {
  size: OverlaySize;

  fallback: T;
  signal?: AbortSignal | undefined;

  timeout?: number | undefined;

  blocked?: { kind: 'question' | 'permission'; message: string };

  focus?: boolean;
}

function environment(
  tui: TUI,
  theme: Theme,
  keys: KeybindingsManager,
  height: number,
): OverlayEnv {
  return {
    theme,
    keys,
    tui,
    rows: () => overlayRows(tui.terminal.rows, height, margin),
    terminal: () => tui.terminal,
    redraw: () => tui.requestRender(),
  };
}

function disposeOnce(view: OverlayView) {
  let disposed = false;
  return () => {
    if (!disposed) {
      disposed = true;
      try {
        view.dispose?.();
      } catch {
        // A cleanup error must not prevent the overlay from settling.
      }
    }
  };
}

function settings(
  { width, height, anchor }: OverlaySize,
  extra: OverlayOptions = {},
): OverlayOptions {
  return { width, maxHeight: `${height}%`, anchor, margin, ...extra };
}

function forward(
  view: OverlayView,
  release: () => void,
  dispose: () => void = () => view.dispose?.(),
): OverlayView {
  let disposed = false;
  const finish = () => {
    if (!disposed) {
      disposed = true;
      release();
      dispose();
    }
  };
  const proxy: OverlayView = {
    render: (width) => view.render(width),
    invalidate: () => view.invalidate(),
    dispose: finish,
  };
  if (view.handleInput) {
    proxy.handleInput = (data) => view.handleInput?.(data);
  }
  if (view.handleMouse) {
    proxy.handleMouse = (
      event: TuiMouseEvent,
    ): TuiMouseEventResult | undefined => view.handleMouse?.(event);
  }
  Object.defineProperty(proxy, 'wantsKeyRelease', {
    enumerable: true,
    get: () => view.wantsKeyRelease,
    set: (value: boolean | undefined) => {
      if (value === undefined) {
        delete view.wantsKeyRelease;
      } else {
        view.wantsKeyRelease = value;
      }
    },
  });
  if (view.capturesViewportInput !== undefined) {
    proxy.capturesViewportInput = view.capturesViewportInput;
  }
  if ('focused' in view) {
    Object.defineProperty(proxy, 'focused', {
      enumerable: true,
      get: () => view.focused,
      set: (value: boolean) => {
        view.focused = value;
      },
    });
  }
  return proxy;
}

export function overlay<T>(
  host: OverlayHost,
  options: OverlayOptionsFor<T>,
  build: (env: OverlayEnv, done: (value: T) => void) => OverlayView,
): Promise<T> {
  const { size, fallback, signal, timeout, blocked, focus } = options;
  if (host.mode !== 'tui' || signal?.aborted) {
    return Promise.resolve(fallback);
  }
  let release = noop;
  let disposeView: () => void = noop;
  return host.ui
    .custom<T>(
      (tui, theme, keys, done) => {
        const cancel = () => done(fallback);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) {
          queueMicrotask(cancel);
        }
        const timer =
          timeout === undefined ? undefined : setTimeout(cancel, timeout);
        release = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
        };
        const view = build(environment(tui, theme, keys, size.height), done);
        disposeView = disposeOnce(view);
        return forward(view, release, () => {
          disposeView();
          done(fallback);
        });
      },
      {
        overlay: true,
        overlayOptions: settings(size),
        ...(blocked ? { blocked } : null),
        ...(focus ? { onHandle: (handle) => handle.focus() } : null),
      },
    )
    .finally(() => {
      release();
      disposeView();
    });
}

export interface HudOptions {
  width: number | `${number}%`;

  height: number;
  anchor: OverlayAnchor;
  visible?: (columns: number, rows: number) => boolean;
}

export function hud(
  host: OverlayHost,
  options: HudOptions,
  build: (env: OverlayEnv, close: () => void) => OverlayView,
): () => void {
  const { width, height, anchor, visible } = options;
  let close = noop;
  let open = true;
  let disposeView: () => void = noop;
  let finalized = false;
  const finalize = () => {
    if (!finalized) {
      finalized = true;
      open = false;
      disposeView();
    }
  };
  void host.ui
    .custom<void>(
      (tui, theme, keys, done) => {
        close = () => {
          if (open) {
            open = false;
            done();
          }
        };
        const view = build(environment(tui, theme, keys, height), close);
        disposeView = disposeOnce(view);
        return forward(view, finalize, () => {
          disposeView();
          finalize();
        });
      },
      {
        overlay: true,
        overlayOptions: settings(
          { width, height, anchor },
          {
            nonCapturing: true,
            ...(visible ? { visible } : null),
          },
        ),
        onHandle: (handle) => handle.unfocus(),
      },
    )
    .catch((error: unknown) => {
      host.ui.notify(`Notice overlay failed: ${String(error)}`, 'error');
    })
    .finally(finalize);
  return () => close();
}
