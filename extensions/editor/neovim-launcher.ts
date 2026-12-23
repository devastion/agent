import { isSshRouted } from '@devastion/lib/events';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { openNeovim } from './neovim.ts';
import type { EditorTarget } from './neovim.ts';

export type NeovimLauncher = ReturnType<typeof neovimLauncher>;

export function neovimLauncher(
  pi: ExtensionAPI,
  mask: (text: string) => string,
  executable?: string,
) {
  let running: Promise<void> | undefined;

  function edit(
    ctx: ExtensionContext,
    tui: TUI,
    target: EditorTarget,
    signal: AbortSignal,
  ) {
    if (running) {
      return;
    }
    if ('path' in target && mask(target.path) !== target.path) {
      return;
    }
    if ('path' in target && isSshRouted(pi.events)) {
      ctx.ui.notify(
        'Local file opening is disabled for SSH workspaces.',
        'warning',
      );
      return;
    }
    const safeTarget =
      'code' in target ? { ...target, code: mask(target.code) } : target;
    running = openNeovim(
      tui,
      ctx.cwd,
      safeTarget,
      () => !signal.aborted,
      signal,
      executable,
    )
      .catch((error: unknown) => {
        if (!signal.aborted) {
          ctx.ui.notify(
            error instanceof Error
              ? mask(error.message)
              : 'Could not open Neovim.',
            'warning',
          );
        }
      })
      .finally(() => {
        running = undefined;
      });
  }

  return { edit, running: () => running };
}
