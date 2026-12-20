import { CustomEditor } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI, TuiAltScreen } from '@earendil-works/pi-tui';

import {
  consumeStashedDraft,
  installMask,
  isSshRouted,
  redact,
  redactionMarker,
  sessionMask,
  listStashedDrafts,
  stashDraft,
} from '@devastion/lib';
import { choose, displayLabel, openCommandPalette } from '@devastion/lib/ui';
import { ActionMenu } from './action-menu.ts';
import { actionsFor } from './actions.ts';
import { attach } from './adapter.ts';
import type { Factory, PromptEditor } from './adapter.ts';
import { cellMotion, cellsFor, currentCell } from './cells.ts';
import type { Cell } from './cells.ts';
import type { Anchor } from './transcript.ts';
import { promptLabel } from './chrome.ts';
import { clipboard, plainText, sourceText } from './clipboard.ts';
import { Registers } from './keys.ts';
import type { Register } from './keys.ts';
import { installLiveCells } from './live-cells.ts';
import { installLiveTranscript } from './live-transcript.ts';
import { openNeovim } from './neovim.ts';
import type { EditorTarget } from './neovim.ts';
import { putLimit, startsShellCommand } from './operations.ts';
import { connectPrompt } from './prompt.ts';
import type { ReaderShortcut } from './prompt.ts';
import { connectReader, ReaderHistory } from './reader-mode.ts';
import { Reader } from './reader.ts';
import { blockText, createTranscript } from './transcript.ts';

function register(text: string): Register {
  return { shape: 'char', parts: [text] };
}

function allowsInsertion(ctx: ExtensionContext, current: string, text: string) {
  if (startsShellCommand(current, plainText(text))) {
    ctx.ui.notify(
      'Use the explicit shell preparation action or copy the text.',
      'warning',
    );
    return false;
  }
  return true;
}

function canScroll(tui: TUI): tui is TuiAltScreen {
  return (
    'scrollBy' in tui &&
    typeof tui.scrollBy === 'function' &&
    'scrollToTop' in tui &&
    typeof tui.scrollToTop === 'function' &&
    'scrollToBottom' in tui &&
    typeof tui.scrollToBottom === 'function'
  );
}

type Transfer = {
  value: Register;
  before: boolean;
  count: number;
  prepare?: true;
};

export default function editor(pi: ExtensionAPI, neovimExecutable?: string) {
  const histories = new Map<string | null, ReaderHistory>();
  let history = new ReaderHistory();
  const registers = new Registers();
  let branchVersion = 0;
  let session: AbortController | undefined;
  let neovim: Promise<void> | undefined;
  let installed:
    | { factory: Factory; previous: Factory | undefined }
    | undefined;
  let closeMask: (() => void) | undefined;
  let maskRevision = 0;
  let opening = false;
  let restoreLiveCells: (() => void) | undefined;
  let liveTui: TUI | undefined;
  let draft:
    | {
        prompt: PromptEditor;
        factory: Factory;
        put: ReturnType<typeof connectPrompt>['put'];
      }
    | undefined;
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
    const branch = overlay.ctx.sessionManager.getBranch();
    const blocks = transcript(branch, live.values(), tools.values());
    overlay.view.update(blocks);
  }

  const mask = (text: string) => sessionMask(pi.events).mask(text);
  const transcript = createTranscript(mask, () => maskRevision);

  function localClipboard(ctx: ExtensionContext, signal: AbortSignal) {
    return clipboard(
      (message) => ctx.ui.notify(message, 'warning'),
      mask,
      signal,
    );
  }

  function editInNeovim(ctx: ExtensionContext, tui: TUI, target: EditorTarget) {
    if (!session || neovim) {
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
    const { signal } = session;
    const safeTarget =
      'code' in target ? { ...target, code: mask(target.code) } : target;
    neovim = openNeovim(
      tui,
      ctx.cwd,
      safeTarget,
      () => !signal.aborted,
      signal,
      neovimExecutable,
    )
      .catch(() => {
        if (!signal.aborted) {
          ctx.ui.notify(
            'Could not open Neovim. Only non-private workspace files are allowed.',
            'warning',
          );
        }
      })
      .finally(() => {
        neovim = undefined;
      });
  }

  async function open(
    ctx: ExtensionContext,
    shortcut: ReaderShortcut = 'gr',
    count = 1,
    target?: Anchor,
  ) {
    if (ctx.mode !== 'tui' || !session || opening || overlay || neovim) {
      return;
    }
    const { signal } = session;
    const origin = draft;
    const before = origin?.prompt.snapshot();
    const factory = ctx.ui.getEditorComponent();
    const version = branchVersion;
    const clip = localClipboard(ctx, signal);
    const copy = (text: string) => {
      void clip.write(register(text)).then((written) => {
        if (written && !signal.aborted) {
          ctx.ui.notify('Copied to clipboard', 'info');
        }
      });
    };
    if (shortcut === 'gc' || shortcut === 'gp') {
      const blocks = transcript(
        ctx.sessionManager.getBranch(),
        live.values(),
        tools.values(),
      );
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
                draft === origin &&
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
            view.menu = new ActionMenu({
              blocks: () => view.blocks,
              current,
              mask,
              theme: () => ctx.ui.theme,
              height: () => Math.floor(tui.terminal.rows * 0.8),
              close: (target) => {
                view.menu = undefined;
                if (target) {
                  jump({ id: target.block.id, offset: target.start }, true);
                }
                tui.requestRender();
              },
              actions: {
                cwd: ctx.cwd,
                copy,
                insert: (text, mode) => {
                  text = mask(text);
                  if (mode === 'prepare' && redactionMarker.test(text)) {
                    return;
                  }
                  if (ctx.ui.getEditorText()) {
                    ctx.ui.notify('Clear or stash the draft first.', 'warning');
                    return;
                  }
                  if (mode === 'prepare' || allowsInsertion(ctx, '', text)) {
                    if (mode === 'prepare' && text.includes('\t')) {
                      ctx.ui.notify(
                        'Pi expands tabs to spaces. Review the command before submitting.',
                        'warning',
                      );
                    }
                    finish({
                      value: register(text.replaceAll('\t', '    ')),
                      before: false,
                      count: 1,
                      ...(mode === 'prepare' ? { prepare: true } : null),
                    });
                  }
                },
                edit: (target) => editInNeovim(ctx, tui, target),
              },
            });
            tui.requestRender();
          }
          const jump = connectReader(
            view,
            history,
            registers,
            clip,
            (value, beforeCursor, count) => {
              const text = mask(plainText(mask(value.parts.join('\n'))));
              const safe = { ...value, parts: text.split('\n') };
              finish({ value: safe, before: beforeCursor, count });
            },
            menu,
          );
          if (signal.aborted || version !== branchVersion) {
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
          } else if (shortcut === 'gy') {
            const block = view.blocks.findLast(
              (candidate) => candidate.role === 'assistant',
            );
            if (block) {
              copy(block.text);
            } else {
              ctx.ui.notify('No assistant message in this branch.', 'info');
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
        const current = draft?.prompt.snapshot();
        if (
          origin &&
          before &&
          draft === origin &&
          version === branchVersion &&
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
      if (version === branchVersion) {
        overlay = undefined;
      }
    }
  }

  const { live, tools, turnTimes, resetLive } = installLiveTranscript(
    pi,
    refresh,
  );
  pi.on('session_tree', ({ oldLeafId, newLeafId }) => {
    branchVersion++;
    overlay?.close();
    overlay = undefined;
    histories.set(oldLeafId, history);
    history = histories.get(newLeafId) ?? new ReaderHistory();
    resetLive();
  });
  pi.on('session_shutdown', async (_event, ctx) => {
    branchVersion++;
    session?.abort();
    session = undefined;
    closeMask?.();
    closeMask = undefined;
    maskRevision++;
    draft?.prompt.dispose();
    draft = undefined;
    registers.clear();
    overlay?.close();
    overlay = undefined;
    resetLive();
    restoreLiveCells?.();
    restoreLiveCells = undefined;
    liveTui = undefined;
    histories.clear();
    history = new ReaderHistory();
    if (installed && ctx.ui.getEditorComponent() === installed.factory) {
      ctx.ui.setEditorComponent(installed.previous);
    }
    installed = undefined;
    await neovim;
  });

  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'tui') {
      return;
    }
    restoreLiveCells?.();
    restoreLiveCells = undefined;
    draft?.prompt.dispose();
    draft = undefined;
    overlay?.close();
    overlay = undefined;
    liveTui = undefined;
    session?.abort();
    session = new AbortController();
    const { signal } = session;
    closeMask?.();
    const ownMask =
      sessionMask(pi.events).mask === redact
        ? installMask(pi.events)
        : undefined;
    maskRevision++;
    const off = pi.events.on('secretify:register', () => {
      maskRevision++;
      queueMicrotask(() => {
        if (!signal.aborted) {
          refresh();
        }
      });
    });
    closeMask = () => {
      off();
      ownMask?.close();
    };
    const clip = localClipboard(ctx, signal);
    const enabled = () =>
      !signal.aborted && liveTui !== undefined && canScroll(liveTui);
    restoreLiveCells = installLiveCells({
      enabled,
      resolve: (source) => {
        const blocks = transcript(
          ctx.sessionManager.getBranch(),
          live.values(),
          tools.values(),
        );
        return blocks.find((block) =>
          'id' in source
            ? block.id === source.id ||
              block.entryId === (source.entryId ?? source.id)
            : block.role === 'user' &&
              block.text === mask(sourceText(mask(source.user))),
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
            text = mask(text);
            if (mode === 'prepare' && redactionMarker.test(text)) {
              return;
            }
            if (ctx.ui.getEditorText()) {
              ctx.ui.notify('Clear or stash the draft first.', 'warning');
              return;
            }
            if (mode === 'prepare' || allowsInsertion(ctx, '', text)) {
              if (Buffer.byteLength(text) > putLimit) {
                ctx.ui.notify(
                  'Vim put would make the draft too large.',
                  'warning',
                );
                return;
              }
              ctx.ui.setEditorText(text);
            }
          },
          edit: (target) => {
            if (liveTui) {
              editInNeovim(ctx, liveTui, target);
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
        (mode, query, hint) => promptLabel(ctx.ui.theme, mode, query, hint),
        (current, text) => allowsInsertion(ctx, current, text),
      );
      if (prompt) {
        let stashIndex = -1;
        const isCurrent = (version: number) =>
          !signal.aborted &&
          draft?.prompt === prompt &&
          version === branchVersion &&
          ctx.ui.getEditorComponent() === factory;
        const canRestore = (version: number, text: string) =>
          isCurrent(version) &&
          !prompt.snapshot().value &&
          allowsInsertion(ctx, '', text);
        const restore = (text: string) => {
          prompt.host.setText(text);
          prompt.mode = 'NORMAL';
          prompt.redraw();
        };
        const restoreFromStash = async (
          direction: -1 | 1,
          consume: boolean,
        ) => {
          if (prompt.snapshot().value) {
            ctx.ui.notify('Clear or stash the current draft first.', 'warning');
            return;
          }
          const version = branchVersion;
          const drafts = await listStashedDrafts();
          if (!isCurrent(version) || prompt.snapshot().value) {
            return;
          }
          if (!drafts.length) {
            ctx.ui.notify('No stashed drafts.', 'info');
            return;
          }
          if (consume) {
            const result = await choose(
              ctx,
              'Restore a stashed prompt',
              drafts.map(
                (item) =>
                  `${item.id} · ${displayLabel(mask(item.text).slice(0, 80).replaceAll(/\s+/gu, ' '))}`,
              ),
              signal,
            );
            const chosen = result === undefined ? undefined : drafts[result];
            if (chosen) {
              await consumeStashedDraft(chosen.id, ({ text }) => {
                if (!canRestore(version, text)) {
                  return false;
                }
                restore(text);
                return true;
              });
            }
            return;
          }
          stashIndex = Math.max(
            0,
            Math.min(drafts.length - 1, stashIndex + direction),
          );
          const selected = drafts[stashIndex];
          if (selected && canRestore(version, selected.text)) {
            restore(selected.text);
          }
        };
        const { put } = connectPrompt(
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
          (action) => {
            if (action.startsWith('scroll:')) {
              if (!canScroll(tui)) {
                ctx.ui.notify(
                  'Transcript scrolling requires fullscreen mode.',
                  'info',
                );
                return;
              }
              const operation = action.slice('scroll:'.length);
              if (operation === 'zt') {
                tui.scrollToTop();
              } else if (operation === 'zb') {
                tui.scrollToBottom();
              } else if (operation === 'zz') {
                tui.scrollBy(-Math.floor(tui.terminal.rows / 2));
              } else if (operation === 'ctrl+e') {
                tui.scrollBy(1);
              } else if (operation === 'ctrl+y') {
                tui.scrollBy(-1);
              } else if (operation === 'ctrl+d') {
                tui.scrollBy(Math.floor(tui.terminal.rows / 2));
              } else if (operation === 'ctrl+u') {
                tui.scrollBy(-Math.floor(tui.terminal.rows / 2));
              } else if (operation === 'ctrl+f') {
                tui.scrollBy(tui.terminal.rows);
              } else if (operation === 'ctrl+b') {
                tui.scrollBy(-tui.terminal.rows);
              }
              return;
            }
            if (action === 'yank') {
              const value = prompt.snapshot().value;
              void clip.write({ shape: 'char', parts: [value] });
              return;
            }
            if (action === 'stash') {
              const value = prompt.snapshot().value;
              if (startsShellCommand('', plainText(value))) {
                ctx.ui.notify(
                  'Shell commands cannot be stashed. The draft was kept.',
                  'warning',
                );
                return;
              }
              const version = branchVersion;
              void stashDraft(value)
                .then((stashed) => {
                  if (!isCurrent(version)) {
                    return;
                  }
                  if (!stashed) {
                    ctx.ui.notify('Prompt draft is empty.', 'info');
                    return;
                  }
                  if (prompt.snapshot().value !== value) {
                    ctx.ui.notify(
                      `Stashed ${stashed.id}; the prompt changed and was kept.`,
                      'info',
                    );
                    return;
                  }
                  restore('');
                  ctx.ui.notify(`Stashed ${stashed.id}.`, 'info');
                })
                .catch(() =>
                  ctx.ui.notify('Could not stash the prompt.', 'warning'),
                );
              return;
            }
            if (action === 'history') {
              if (prompt.snapshot().value) {
                ctx.ui.notify(
                  'Clear or stash the current draft first.',
                  'warning',
                );
                return;
              }
              const version = branchVersion;
              const blocks = transcript(
                ctx.sessionManager.getBranch(),
                [],
                [],
              ).filter((block) => block.role === 'user');
              if (!blocks.length) {
                ctx.ui.notify('No prompt history in this session.', 'info');
                return;
              }
              const options = blocks.map(
                (block, index) =>
                  `${index + 1} · ${displayLabel(block.text.slice(0, 100).replaceAll(/\s+/gu, ' '))}`,
              );
              void choose(
                ctx,
                'Select a previous prompt',
                options,
                signal,
              ).then((result) => {
                const block = result === undefined ? undefined : blocks[result];
                if (block && canRestore(version, block.text)) {
                  restore(block.text);
                }
              });
              return;
            }
            if (action === 'transcriptSearch') {
              void open(ctx, 'g/').catch(() =>
                ctx.ui.notify('Could not search the transcript.', 'warning'),
              );
              return;
            }
            if (action === 'putCode') {
              void open(ctx, 'gp').catch(() =>
                ctx.ui.notify(
                  'Could not insert the last code block.',
                  'warning',
                ),
              );
              return;
            }
            if (action === 'queue') {
              if (ctx.isIdle()) {
                ctx.ui.notify(
                  'Queue is available while Pi is responding.',
                  'warning',
                );
                return;
              }
              const handler = [...prompt.host.actionHandlers].find(
                ([binding]) => binding === 'app.message.followUp',
              )?.[1];
              if (handler) {
                handler();
              } else {
                ctx.ui.notify('Queue action is unavailable.', 'warning');
              }
              return;
            }
            if (action === 'help') {
              ctx.ui.notify(
                'Normal: h j k l w b e 0 ^ $ · d/c/y operators · v visual · / search · u undo · Ctrl+r redo · Space leader · g reader · [ ] transcript jumps',
                'info',
              );
              return;
            }
            if (action === 'stashBrowse') {
              void restoreFromStash(1, true).catch(() =>
                ctx.ui.notify('Could not read stashed prompts.', 'warning'),
              );
              return;
            }
            if (action === '[s' || action === ']s') {
              void restoreFromStash(action === '[s' ? -1 : 1, false).catch(() =>
                ctx.ui.notify('Could not read stashed prompts.', 'warning'),
              );
              return;
            }
            if (action === 'compact') {
              ctx.compact();
              return;
            }
            if (action === 'usage') {
              const usage = ctx.getContextUsage();
              ctx.ui.notify(
                usage
                  ? `${usage.tokens ?? 'Unknown'} / ${usage.contextWindow} tokens`
                  : 'Context usage unavailable.',
                'info',
              );
              return;
            }
            if (action === 'palette') {
              void openCommandPalette(pi, ctx, signal).catch(() =>
                ctx.ui.notify('Could not open the command palette.', 'warning'),
              );
              return;
            }
            if (
              action === 'app.clipboard.pasteImage' &&
              prompt.host.onPasteImage
            ) {
              prompt.host.onPasteImage();
              return;
            }
            const handler = [...prompt.host.actionHandlers].find(
              ([binding]) => binding === action,
            )?.[1];
            if (handler) {
              handler();
            } else {
              ctx.ui.notify(`No action available for ${action}.`, 'warning');
            }
          },
        );
        draft = { prompt, put, factory };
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
