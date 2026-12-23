import {
  installSecretMask,
  redact,
  secretEvents,
  sessionSecretMask,
} from '@devastion/lib/permissions';
import { sanitizeTerminalText } from '@devastion/lib/ui';
import { promptLabel } from './mode-badge.ts';
import { CustomEditor } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { actionsFor } from './transcript/cell-menu.ts';
import { attach } from './prompt/pi-adapter.ts';
import type { Factory } from './prompt/pi-adapter.ts';
import { draftText, register } from './prompt/cell-insertion.ts';
import { neovimLauncher } from './neovim-launcher.ts';
import { clipboard } from './clipboard.ts';
import { Registers } from './vim/keys.ts';
import { installLiveCells } from './transcript/live-cells.ts';
import { installLiveTranscript } from './transcript/live-messages.ts';
import { readerOpener } from './reader/open-reader.ts';
import type { Draft } from './reader/open-reader.ts';
import {
  allowsInsertion,
  canScroll,
  promptActions,
} from './prompt/shortcut-actions.ts';
import { connectPrompt } from './prompt/commands.ts';
import { ReaderHistory } from './reader/commands.ts';
import { connectShortcuts } from './shortcut-help.ts';
import { createTranscript } from './transcript/blocks.ts';

export default function editor(pi: ExtensionAPI, neovimExecutable?: string) {
  const registers = new Registers();
  const histories = new Map<string | null, ReaderHistory>();
  const branch = { version: 0, history: new ReaderHistory() };
  let session: AbortController | undefined;
  let installed:
    | { factory: Factory; previous: Factory | undefined }
    | undefined;
  let closeMask: (() => void) | undefined;
  let maskRevision = 0;
  let restoreLiveCells: (() => void) | undefined;
  let liveTui: TUI | undefined;
  let draft: Draft | undefined;

  const mask = (text: string) => sessionSecretMask(pi.events).mask(text);
  const transcript = createTranscript(mask, () => maskRevision);

  const neovim = neovimLauncher(pi, mask, neovimExecutable);
  const blocksFor = (ctx: ExtensionContext) =>
    transcript(ctx.sessionManager.getBranch(), live.values(), tools.values());
  const reader = readerOpener({
    pi,
    registers,
    neovim,
    mask,
    blocksFor,
    branch,
    draft: () => draft,
    signal: () => session?.signal,
  });
  const { open } = reader;

  const { live, tools, turnTimes, resetLive } = installLiveTranscript(
    pi,
    reader.refresh,
  );
  pi.on('session_tree', ({ oldLeafId, newLeafId }) => {
    branch.version++;
    draft?.invalidate();
    reader.close();
    histories.set(oldLeafId, branch.history);
    branch.history = histories.get(newLeafId) ?? new ReaderHistory();
    resetLive();
  });
  pi.on('session_shutdown', async (_event, ctx) => {
    branch.version++;
    session?.abort();
    session = undefined;
    closeMask?.();
    closeMask = undefined;
    maskRevision++;
    draft?.prompt.dispose();
    draft = undefined;
    registers.clear();
    reader.close();
    resetLive();
    restoreLiveCells?.();
    restoreLiveCells = undefined;
    liveTui = undefined;
    histories.clear();
    branch.history = new ReaderHistory();
    if (installed && ctx.ui.getEditorComponent() === installed.factory) {
      ctx.ui.setEditorComponent(installed.previous);
    }
    installed = undefined;
    await neovim.running();
  });

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') {
      return;
    }
    restoreLiveCells?.();
    restoreLiveCells = undefined;
    draft?.prompt.dispose();
    draft = undefined;
    reader.close();
    liveTui = undefined;
    session?.abort();
    session = new AbortController();
    const { signal } = session;
    closeMask?.();
    const ownMask =
      sessionSecretMask(pi.events).mask === redact
        ? installSecretMask(pi.events)
        : undefined;
    maskRevision++;
    const off = pi.events.on(secretEvents.register, () => {
      maskRevision++;
      queueMicrotask(() => {
        if (!signal.aborted) {
          reader.refresh();
        }
      });
    });
    closeMask = () => {
      off();
      ownMask?.close();
    };
    const clip = clipboard(
      (message) => ctx.ui.notify(message, 'warning'),
      mask,
      signal,
    );
    const enabled = () =>
      !signal.aborted && liveTui !== undefined && canScroll(liveTui);
    restoreLiveCells = installLiveCells({
      enabled,
      resolve: (source) => {
        return blocksFor(ctx).find((block) =>
          'id' in source
            ? block.id === source.id ||
              block.entryId === (source.entryId ?? source.id)
            : block.role === 'user' &&
              block.text === mask(sanitizeTerminalText(mask(source.user))),
        );
      },
      duration: (id) => {
        const elapsed = turnTimes.get(id);
        return elapsed === undefined
          ? undefined
          : `· ${(elapsed / 1000).toFixed(1)}s`;
      },
      paint: (text, muted) =>
        muted
          ? ctx.ui.theme.fg('muted', text)
          : ctx.ui.theme.bg('selectedBg', text),
      redraw: () => liveTui?.requestRender(),
      run: (cell, key, copied) => {
        if (!enabled()) {
          return;
        }
        if (key === '') {
          void open(ctx, 'ga', 1, {
            id: cell.block.id,
            offset: cell.start,
          }).catch(() =>
            ctx.ui.notify(
              'Could not open the Vim transcript reader.',
              'warning',
            ),
          );
          return;
        }
        const actions = actionsFor(cell, {
          cwd: ctx.cwd,
          copy: (text) => {
            void clip
              .write({ shape: 'char', parts: [text] })
              .then((written) => {
                if (signal.aborted) {
                  return;
                }
                if (written) {
                  copied();
                } else {
                  ctx.ui.notify('Could not copy to clipboard.', 'warning');
                }
              });
          },
          insert: (text, mode) => {
            const value = draftText(ctx, mask, text, mode);
            if (value === undefined) {
              return;
            }
            if (draft && ctx.ui.getEditorComponent() === draft.factory) {
              draft.put(register(value), false, 1, mode === 'prepare');
            } else {
              ctx.ui.setEditorText(value);
            }
          },
          edit: (target) => {
            if (liveTui) {
              neovim.edit(ctx, liveTui, target, signal);
            }
          },
        });
        actions.find((item) => item.key === key)?.run();
      },
    });
    pi.registerCommand('vim', {
      description: 'Open the Vim transcript reader',
      handler: async (_args, commandContext) => open(commandContext),
    });
    const currentFactory = ctx.ui.getEditorComponent();
    const previous =
      installed && installed.factory === currentFactory
        ? installed.previous
        : currentFactory;
    let warned = false;
    const factory: Factory = (tui, theme, keybindings) => {
      draft?.prompt.dispose();
      draft = undefined;
      liveTui = tui;
      const editor =
        previous?.(tui, theme, keybindings) ??
        new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
      const prompt = attach(
        editor,
        keybindings,
        () => tui.requestRender(),
        () => {
          if (ctx.isIdle()) {
            return false;
          }
          ctx.abort();
          return true;
        },
        (text) => ctx.ui.theme.bg('selectedBg', text),
        (mode, query) => promptLabel(ctx.ui.theme, mode, query),
        (data) => tui.terminal.write(data),
        (current, text) => allowsInsertion(ctx, current, text),
      );
      if (prompt) {
        const isCurrent = () =>
          !signal.aborted &&
          draft?.prompt === prompt &&
          ctx.ui.getEditorComponent() === factory;
        const { put, runShortcut, unavailableEdit, invalidate } = connectPrompt(
          prompt,
          registers,
          clip,
          (shortcut, count) => {
            void open(ctx, shortcut, count).catch(() =>
              ctx.ui.notify(
                'Could not open the Vim transcript reader.',
                'warning',
              ),
            );
          },
          (message) => ctx.ui.notify(message, 'warning'),
          promptActions({
            pi,
            ctx,
            prompt,
            clip,
            tui,
            signal,
            mask,
            transcript,
            open: (shortcut) => open(ctx, shortcut),
            getVersion: () => branch.version,
            isCurrent: (version) => version === branch.version && isCurrent(),
            help: () => showHelp(),
          }),
          mask,
        );
        const showHelp = connectShortcuts(
          ctx,
          prompt,
          isCurrent,
          runShortcut,
          unavailableEdit,
        );
        draft = { prompt, put, factory, invalidate };
      } else if (!warned) {
        warned = true;
        ctx.ui.notify('Vim prompt is unavailable with this editor.', 'warning');
      }
      return editor;
    };
    installed = { factory, previous };
    ctx.ui.setEditorComponent(factory);
  });
}
