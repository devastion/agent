import { isSshRouted, redactionMarker } from '@devastion/lib';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import type { Register } from './keys.ts';
import { openNeovim } from './neovim.ts';
import type { EditorTarget } from './neovim.ts';
import { putLimit } from './operations.ts';
import { allowsInsertion } from './prompt-actions.ts';

export function register(text: string): Register {
  return { shape: 'char', parts: [text] };
}

/** Checks text that a transcript action wants to put in the draft. */
export function draftText(
  ctx: ExtensionContext,
  mask: (text: string) => string,
  source: string,
  mode?: 'prepare' | 'restore',
) {
  const text = mask(source);
  if (mode === 'prepare' && redactionMarker.test(text)) {
    return undefined;
  }
  if (ctx.ui.getEditorText()) {
    ctx.ui.notify('Clear or stash the draft first.', 'warning');
    return undefined;
  }
  if (mode !== 'prepare' && !allowsInsertion(ctx, '', text)) {
    return undefined;
  }
  const expanded = text.replaceAll('\t', '    ');
  if (Buffer.byteLength(expanded) > putLimit) {
    ctx.ui.notify('Vim put would make the draft too large.', 'warning');
    return undefined;
  }
  if (mode === 'prepare' && expanded !== text) {
    ctx.ui.notify(
      'Pi expands tabs to spaces. Review the command before submitting.',
      'warning',
    );
  }
  return expanded;
}

export type NeovimLauncher = ReturnType<typeof neovimLauncher>;

/** Opens files and code cells in Neovim, one at a time. */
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
