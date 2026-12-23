import { ActionMenu } from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI } from '@earendil-works/pi-tui';
import { cellId, cellMenu } from './actions.ts';
import type { Factory, PromptEditor } from './adapter.ts';
import { draftText, register } from './cell-actions.ts';
import type { NeovimLauncher } from './cell-actions.ts';
import { cellMotion, cellsFor, currentCell } from './cells.ts';
import type { Cell } from './cells.ts';
import { clipboard } from './clipboard.ts';
import { plainText } from './plain-text.ts';
import type { Register, Registers } from './keys.ts';
import type { EditorTarget } from './neovim.ts';
import type { connectPrompt } from './prompt.ts';
import { connectReader } from './reader-mode.ts';
import type { ReaderHistory } from './reader-mode.ts';
import { Reader } from './reader.ts';
import type { ReaderShortcut } from './shortcuts.ts';
import { blockText } from './transcript.ts';
import type { Anchor, Block } from './transcript.ts';

type Transfer = {
  value: Register;
  before: boolean;
  count: number;
  prepare?: true;
};

/** The prompt that a yank from the reader goes to. */
export type Draft = {
  prompt: PromptEditor;
  factory: Factory;
} & Pick<ReturnType<typeof connectPrompt>, 'put' | 'invalidate'>;

type Options = {
  pi: ExtensionAPI;
  registers: Registers;
  neovim: NeovimLauncher;
  mask: (text: string) => string;
  blocksFor: (ctx: ExtensionContext) => Array<Block>;
  /** The version changes when the session or its branch does. */
  branch: { version: number; history: ReaderHistory };
  draft: () => Draft | undefined;
  signal: () => AbortSignal | undefined;
};

/** Opens the transcript reader and moves its yanks into the draft. */
export function readerOpener(options: Options) {
  const { pi, registers, neovim, mask, blocksFor, branch, draft } = options;
  let opening = false;
  let overlay:
    | {
        view: Reader;
        ctx: ExtensionContext;
        close: () => void;
      }
    | undefined;

  function refresh() {
    if (!overlay) {
      return;
    }
    overlay.view.update(blocksFor(overlay.ctx));
  }

  function close() {
    overlay?.close();
    overlay = undefined;
  }

  async function open(
    ctx: ExtensionContext,
    shortcut: ReaderShortcut = 'gr',
    count = 1,
    target?: Anchor,
  ) {
    const signal = options.signal();
    if (
      ctx.mode !== 'tui' ||
      !signal ||
      opening ||
      overlay ||
      neovim.running()
    ) {
      return;
    }
    const edit = (tui: TUI, target: EditorTarget) =>
      neovim.edit(ctx, tui, target, signal);
    const origin = draft();
    const before = origin?.prompt.snapshot();
    const factory = ctx.ui.getEditorComponent();
    const version = branch.version;
    const clip = clipboard(
      (message) => ctx.ui.notify(message, 'warning'),
      mask,
      signal,
    );
    const copy = (text: string) => {
      void clip.write(register(text)).then((written) => {
        if (written && !signal.aborted) {
          ctx.ui.notify('Copied to clipboard', 'info');
        }
      });
    };
    if (shortcut === 'gc' || shortcut === 'gp') {
      const blocks = blocksFor(ctx);
      for (const block of blocks.reverse()) {
        if (!block.role) {
          continue;
        }
        const code = cellsFor(block).findLast((cell) => cell.kind === 'code');
        if (!code) {
          continue;
        }
        if (shortcut === 'gc') {
          copy(code.text);
        } else {
          origin?.put(register(code.text.replaceAll('\t', '    ')), false);
        }
        return;
      }
      ctx.ui.notify('No code block in this branch.', 'warning');
      return;
    }
    if (shortcut === 'gy') {
      const block = blocksFor(ctx).findLast(
        (candidate) => candidate.role === 'assistant',
      );
      if (block) {
        copy(block.text);
      } else {
        ctx.ui.notify('No assistant message in this branch.', 'info');
      }
      return;
    }
    opening = true;
    try {
      const transfer = await ctx.ui.custom<Transfer | undefined>(
        (tui, _theme, _keybindings, done) => {
          let closed = false;
          const finish = (transfer?: Transfer) => {
            if (!closed) {
              closed = true;
              done(transfer);
            }
          };
          const close = () => finish();
          const view = new Reader({
            dimensions: () => Math.floor(tui.terminal.rows * 0.8),
            redraw: () => tui.requestRender(),
            close,
            interrupt: (key) => {
              if (!ctx.isIdle()) {
                ctx.abort();
              } else if (
                draft() === origin &&
                ctx.ui.getEditorComponent() === factory
              ) {
                origin?.prompt.nativeInput(key);
              }
            },
            paint: (value) => ctx.ui.theme.bg('selectedBg', value),
            theme: () => ctx.ui.theme,
            hideThinking: pi.getSettings().hideThinkingBlock ?? false,
          });
          function menu(current?: Cell) {
            const cells = cellMenu(() => view.blocks, {
              cwd: ctx.cwd,
              copy,
              insert: (text, mode) => {
                const value = draftText(ctx, mask, text, mode);
                if (value !== undefined) {
                  finish({
                    value: register(value),
                    before: false,
                    count: 1,
                    ...(mode === 'prepare' ? { prepare: true } : null),
                  });
                }
              },
              edit: (target) => edit(tui, target),
            });
            view.menu = new ActionMenu({
              items: () => cells.items(),
              current: current && cellId(current),
              mask,
              theme: () => ctx.ui.theme,
              height: () => Math.floor(tui.terminal.rows * 0.8),
              close: (id) => {
                view.menu = undefined;
                const target = id === undefined ? undefined : cells.cell(id);
                if (target) {
                  jump({ id: target.block.id, offset: target.start }, true);
                }
                tui.requestRender();
              },
            });
            tui.requestRender();
          }
          const jump = connectReader(
            view,
            branch.history,
            registers,
            clip,
            (value, beforeCursor, count) => {
              const text = mask(plainText(mask(value.parts.join('\n'))));
              const safe = { ...value, parts: text.split('\n') };
              finish({ value: safe, before: beforeCursor, count });
            },
            menu,
          );
          if (signal.aborted || version !== branch.version) {
            close();
            return view;
          }
          overlay = { view, ctx, close };
          refresh();
          const last = view.visibleBlocks.at(-1);
          if (!view.anchor && last) {
            view.anchor = {
              id: last.id,
              offset:
                blockText(last, view.folded.has(last.id)).lastIndexOf('\n') + 1,
            };
          }
          if (shortcut === 'g/') {
            view.handleInput('/');
          } else if (
            shortcut === 'gm' ||
            shortcut === 'gM' ||
            shortcut === 'ge'
          ) {
            const block = view.blocks.findLast((candidate) =>
              shortcut === 'gm'
                ? candidate.role === 'assistant'
                : shortcut === 'gM'
                  ? candidate.role === 'user'
                  : candidate.tool?.error,
            );
            if (block) {
              jump({ id: block.id, offset: 0 }, true);
            } else {
              ctx.ui.notify('No matching message in this branch.', 'info');
            }
          } else if (shortcut.startsWith('[') || shortcut.startsWith(']')) {
            const current = view.anchor;
            const target = current
              ? cellMotion(view.blocks, current, shortcut, count)
              : undefined;
            if (target) {
              jump(target, true);
            } else {
              ctx.ui.notify('No matching transcript item.', 'info');
            }
          }
          if (shortcut === 'ga') {
            if (target) {
              jump(target);
            }
            const anchor = view.anchor;
            const block = view.visibleBlocks.find(
              ({ id }) => id === anchor?.id,
            );
            menu(block && currentCell(block, anchor?.offset ?? 0));
          }
          if (shortcut === 'gt') {
            const tool = view.blocks.findLast((block) => block.tool);
            if (tool) {
              jump({ id: tool.id, offset: 0 });
            } else {
              ctx.ui.notify('No tool call in this branch.', 'warning');
            }
          }
          return view;
        },
        {
          overlay: true,
          overlayOptions: {
            width: '94%',
            maxHeight: '80%',
            anchor: 'top-center',
            margin: 1,
          },
        },
      );
      if (transfer) {
        const current = draft()?.prompt.snapshot();
        if (
          origin &&
          before &&
          draft() === origin &&
          version === branch.version &&
          origin.factory === factory &&
          factory === ctx.ui.getEditorComponent() &&
          before.value === current?.value &&
          before.offset === current.offset
        ) {
          origin.put(
            transfer.value,
            transfer.before,
            transfer.count,
            transfer.prepare,
          );
        } else {
          ctx.ui.notify(
            'The prompt changed; the yank was not inserted.',
            'warning',
          );
        }
      }
    } finally {
      opening = false;
      if (version === branch.version) {
        overlay = undefined;
      }
    }
  }

  return { open, refresh, close };
}
