import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { hasErrorCode, isRecord } from '@devastion/lib';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import type { TUI, TuiAltScreen } from '@earendil-works/pi-tui';
import { choose, displayLabel, openCommandPalette } from '@devastion/lib/ui';
import type { PromptEditor } from './adapter.ts';
import { plainText } from './clipboard.ts';
import type { Clipboard } from './clipboard.ts';
import { startsShellCommand } from './operations.ts';
import type { ReaderShortcut } from './shortcuts.ts';
import type { createTranscript } from './transcript.ts';

const stashDirectory = join(homedir(), '.local', 'share', 'pi');
const stashPath = join(stashDirectory, 'prompt-stash.json');
const stashLock = join(stashDirectory, 'prompt-stash.lock.sqlite');
const stashLimit = 30;
let stashPending: Promise<unknown> = Promise.resolve();

export type Draft = { id: string; text: string; created: number };

export async function listStashedDrafts(): Promise<Array<Draft>> {
  let source: string;
  try {
    source = await readFile(stashPath, 'utf8');
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return [];
    }
    throw error;
  }
  const value: unknown = JSON.parse(source);
  if (!Array.isArray(value)) {
    throw new Error('Invalid prompt stash');
  }
  return value
    .flatMap((item: unknown) =>
      isRecord(item) &&
      typeof item['id'] === 'string' &&
      typeof item['text'] === 'string' &&
      typeof item['created'] === 'number'
        ? [{ id: item['id'], text: item['text'], created: item['created'] }]
        : [],
    )
    .slice(-stashLimit);
}

async function saveStashedDrafts(items: Array<Draft>) {
  const temporary = await mkdtemp(join(stashDirectory, '.prompt-stash-'));
  try {
    const file = join(temporary, 'drafts.json');
    await writeFile(file, JSON.stringify(items.slice(-stashLimit)) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(file, stashPath);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function updateStash<T>(change: (items: Array<Draft>) => Promise<T>) {
  const result = stashPending.then(async () => {
    await mkdir(stashDirectory, { recursive: true, mode: 0o700 });
    using database = new DatabaseSync(stashLock);
    const deadline = performance.now() + 3000;
    while (true) {
      try {
        database.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if (!isRecord(error) || error['errcode'] !== 5) {
          throw error;
        }
        if (performance.now() >= deadline) {
          throw new Error('The prompt stash is locked.', { cause: error });
        }
        await pause(25);
      }
    }
    return await change(await listStashedDrafts());
  });
  stashPending = result.catch(() => undefined);
  return result;
}

export function stashDraft(text: string) {
  if (!text.trim()) {
    return Promise.resolve('empty' as const);
  }
  return updateStash(async (items) => {
    if (items.length >= stashLimit) {
      return 'full' as const;
    }
    const draft = {
      id: crypto.randomUUID().slice(0, 8),
      text,
      created: Date.now(),
    };
    items.push(draft);
    await saveStashedDrafts(items);
    return draft;
  });
}

export function consumeStashedDraft(
  id: string,
  accept: (draft: Draft) => boolean,
) {
  return updateStash(async (items) => {
    const index = items.findIndex((draft) => draft.id === id);
    const draft = items[index];
    if (!draft || !accept(draft)) {
      return;
    }
    items.splice(index, 1);
    await saveStashedDrafts(items);
  });
}

export function allowsInsertion(
  ctx: ExtensionContext,
  current: string,
  text: string,
) {
  if (startsShellCommand(current, plainText(text))) {
    ctx.ui.notify(
      'Use the explicit shell preparation action or copy the text.',
      'warning',
    );
    return false;
  }
  return true;
}

export function canScroll(tui: TUI): tui is TuiAltScreen {
  return (
    'scrollBy' in tui &&
    typeof tui.scrollBy === 'function' &&
    'scrollToTop' in tui &&
    typeof tui.scrollToTop === 'function' &&
    'scrollToBottom' in tui &&
    typeof tui.scrollToBottom === 'function'
  );
}

type Options = {
  pi: ExtensionAPI;
  ctx: ExtensionContext;
  prompt: PromptEditor;
  clip: Clipboard;
  tui: TUI;
  signal: AbortSignal;
  mask: (text: string) => string;
  transcript: ReturnType<typeof createTranscript>;
  open: (shortcut: ReaderShortcut) => Promise<void>;
  help: () => Promise<void>;
  getVersion: () => number;
  isCurrent: (version: number) => boolean;
};

export function promptActions({
  pi,
  ctx,
  prompt,
  clip,
  tui,
  signal,
  mask,
  transcript,
  open,
  help,
  getVersion,
  isCurrent,
}: Options) {
  let stashIndex = -1;
  const canRestore = (version: number, text: string) =>
    isCurrent(version) &&
    !prompt.snapshot().value &&
    allowsInsertion(ctx, '', text);
  const restore = (text: string) => {
    prompt.host.setText(text);
    prompt.mode = 'NORMAL';
    prompt.redraw();
  };
  const restoreFromStash = async (direction: -1 | 1, consume: boolean) => {
    if (prompt.snapshot().value) {
      ctx.ui.notify('Clear or stash the current draft first.', 'warning');
      return;
    }
    const version = getVersion();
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

  return (action: string) => {
    if (action.startsWith('scroll:')) {
      if (!canScroll(tui)) {
        ctx.ui.notify('Transcript scrolling requires fullscreen mode.', 'info');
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
      const version = getVersion();
      void stashDraft(value)
        .then((stashed) => {
          if (!isCurrent(version)) {
            return;
          }
          if (stashed === 'empty') {
            ctx.ui.notify('Prompt draft is empty.', 'info');
            return;
          }
          if (stashed === 'full') {
            ctx.ui.notify(
              `${stashLimit} drafts are already stashed. Restore one first. The draft was kept.`,
              'warning',
            );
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
        .catch(() => ctx.ui.notify('Could not stash the prompt.', 'warning'));
      return;
    }
    if (action === 'history') {
      if (prompt.snapshot().value) {
        ctx.ui.notify('Clear or stash the current draft first.', 'warning');
        return;
      }
      const version = getVersion();
      const blocks = transcript(ctx.sessionManager.getBranch(), [], []).filter(
        (block) => block.role === 'user',
      );
      if (!blocks.length) {
        ctx.ui.notify('No prompt history in this session.', 'info');
        return;
      }
      const options = blocks.map(
        (block, index) =>
          `${index + 1} · ${displayLabel(block.text.slice(0, 100).replaceAll(/\s+/gu, ' '))}`,
      );
      void choose(ctx, 'Select a previous prompt', options, signal)
        .then((result) => {
          const block = result === undefined ? undefined : blocks[result];
          if (block && canRestore(version, block.text)) {
            restore(block.text);
          }
        })
        .catch(() =>
          ctx.ui.notify('Could not open prompt history.', 'warning'),
        );
      return;
    }
    if (action === 'transcriptSearch') {
      void open('g/').catch(() =>
        ctx.ui.notify('Could not search the transcript.', 'warning'),
      );
      return;
    }
    if (action === 'putCode') {
      void open('gp').catch(() =>
        ctx.ui.notify('Could not insert the last code block.', 'warning'),
      );
      return;
    }
    if (action === 'queue') {
      if (ctx.isIdle()) {
        ctx.ui.notify('Queue is available while Pi is responding.', 'warning');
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
      void help().catch(() =>
        ctx.ui.notify('Could not open shortcuts.', 'warning'),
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
    if (action === 'app.clipboard.pasteImage' && prompt.host.onPasteImage) {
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
  };
}
