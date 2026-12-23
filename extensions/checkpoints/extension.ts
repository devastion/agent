import { isUtf8 } from 'node:buffer';
import { access } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { warn } from '@devastion/lib/diagnostics';
import { isSshRouted } from '@devastion/lib/events';
import {
  captureThrough,
  isFileMutationTool,
  pathFromToolInput,
  resolveToolPath,
  restoreFile,
} from '@devastion/lib/files';
import type { FileSnapshot } from '@devastion/lib/files';
import {
  installWorkspaceTrust,
  isTrustedWorkspace,
  sessionSecretMask,
} from '@devastion/lib/permissions';
import type { Sandbox } from '@devastion/lib/permissions';
import { bashCapture } from './bash-capture.ts';
import { changedFiles } from './git-status.ts';
import { headCommit, headVersion } from './head-version.ts';
import { firstCheckpoints, selectRewindFiles } from './rewind.ts';
import { checkpointMetadata, checkpointStore } from './snapshot-store.ts';
import {
  chooseOptionIndex,
  sanitizeTerminalText,
  confirmAction,
  confirmPreview,
  displayLabel,
  openPageBrowser,
  queueUserDialog,
} from '@devastion/lib/ui';
import {
  createEditTool,
  createEditToolDefinition,
  createWriteToolDefinition,
  generateUnifiedPatch,
  getAgentDir,
  withFileMutationQueue,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';

import { recordAction } from '@devastion/telemetry';

const parents = new WeakMap<ExtensionContext['sessionManager'], ExtensionAPI>();

const describe = (file: FileSnapshot) =>
  file.bytes === null
    ? 'absent'
    : `mode ${file.mode.toString(8)}, ${Buffer.byteLength(file.bytes, 'base64')} bytes`;

export function restorePreview(current: FileSnapshot, original: FileSnapshot) {
  const header = `${original.path}\n${describe(current)} → ${describe(original)}`;
  const before = Buffer.from(current.bytes ?? '', 'base64');
  const after = Buffer.from(original.bytes ?? '', 'base64');
  if (
    before.includes(0) ||
    after.includes(0) ||
    before.length + after.length > 128 * 1024 ||
    !isUtf8(before) ||
    !isUtf8(after)
  ) {
    return (
      header +
      '\nLarge or binary file. Compare checksums:\n' +
      current.digest +
      '\n' +
      original.digest
    );
  }
  return (
    header +
    '\n' +
    generateUnifiedPatch(original.path, before.toString(), after.toString())
  );
}

async function editTarget(path: string, ctx: ExtensionContext) {
  let target = resolveToolPath(path, ctx.cwd);
  const lookup = createEditTool(ctx.cwd, {
    operations: {
      access: (file) => access(file),
      readFile: (file) => {
        target = file;
        return Promise.reject(new Error('Lookup only.'));
      },
      writeFile: () => Promise.reject(new Error('Lookup only.')),
    },
  });
  await lookup
    .execute(
      'checkpoint',
      { path, edits: [{ oldText: 'a', newText: 'b' }] },
      ctx.signal,
    )
    .catch(() => undefined);
  return target;
}

async function checkpointSnapshot(
  sandbox: Sandbox | undefined,
  ctx: ExtensionContext,
  path: string,
  approver = ctx,
  signal = ctx.signal,
) {
  const file = await captureThrough(sandbox, ctx.cwd, path, approver, signal);
  if (!file) {
    throw new Error('Snapshot unavailable.');
  }
  return file;
}

export async function saveFiles(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  paths: ReadonlyArray<string>,
  { sandbox, retention = 20 }: { sandbox?: Sandbox; retention?: number },
): Promise<ReadonlyArray<string>> {
  const store = await checkpointStore(getAgentDir(), ctx.cwd);
  const skipped: Array<string> = [];
  for (const path of paths) {
    try {
      const id = await store.save(
        await checkpointSnapshot(sandbox, ctx, path),
        true,
        retention,
      );
      pi.appendEntry('agent:checkpoint', {
        id,
        path: sanitizeTerminalText(sessionSecretMask(pi.events).mask(path)),
        automatic: true,
      });
      recordAction(ctx, 'checkpoint_auto', 'success');
    } catch {
      recordAction(ctx, 'checkpoint_auto', 'error');
      skipped.push(path);
    }
  }
  return skipped;
}

function usable(ctx: ExtensionContext) {
  if (
    ctx.mode === 'tui' &&
    ctx.hasUI &&
    ctx.isIdle() &&
    isTrustedWorkspace(ctx)
  ) {
    return true;
  }
  ctx.ui.notify(
    'Use this command in an idle, trusted interactive workspace.',
    'warning',
  );
  return false;
}

export default function checkpoints(
  pi: ExtensionAPI,
  sandbox?: Sandbox,
  {
    automatic = true,
    retention = 20,
    bash = true,
  }: { automatic?: boolean; retention?: number; bash?: boolean } = {},
  parent?: ExtensionContext,
) {
  const mask = (value: string) =>
    sanitizeTerminalText(sessionSecretMask(pi.events).mask(value));
  const capture = (ctx: ExtensionContext, path: string, signal = ctx.signal) =>
    isSshRouted(pi.events)
      ? Promise.reject(new Error('Remote checkpoints are unavailable.'))
      : checkpointSnapshot(sandbox, ctx, path, parent ?? ctx, signal);
  async function save(
    ctx: ExtensionContext,
    original: FileSnapshot,
    auto: boolean,
    log = true,
  ) {
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const id = await store.save(original, auto, retention);
    if (!log) {
      return id;
    }
    const owner = parent ? parents.get(parent.sessionManager) : pi;
    owner?.appendEntry('agent:checkpoint', {
      id,
      path: mask(original.path),
      automatic: auto,
    });
    return id;
  }
  if (automatic) {
    if (!sandbox) {
      const cwd = process.cwd();
      pi.registerTool({
        ...createEditToolDefinition(cwd),
        defaultActive: false,
        executionMode: 'sequential',
      });
      pi.registerTool({
        ...createWriteToolDefinition(cwd),
        defaultActive: false,
        executionMode: 'sequential',
      });
    }
    pi.on('tool_call', async (event, ctx) => {
      if (!isFileMutationTool(event.toolName)) {
        return;
      }
      const path = pathFromToolInput(event.input);
      if (!path) {
        return;
      }
      try {
        const target =
          event.toolName === 'edit'
            ? await editTarget(path, ctx)
            : resolveToolPath(path, ctx.cwd);
        await save(ctx, await capture(ctx, relative(ctx.cwd, target)), true);
        recordAction(parent ?? ctx, 'checkpoint_auto', 'success');
      } catch (error) {
        recordAction(parent ?? ctx, 'checkpoint_auto', 'error');
        (parent ?? ctx).ui.notify(
          'Checkpoint skipped. ' + mask(String(error)),
          'warning',
        );
      }
    });
  }
  if (automatic && bash) {
    const captures = bashCapture({
      capture,
      save: async (ctx, file) => {
        await save(ctx, file, true);
      },
      shell: (ctx) => sandbox?.shell(parent ?? ctx),
      headCommit,
      headVersion,
      warn: (ctx, text) => warn(parent ?? ctx, text),
    });
    pi.on('tool_call', async (event, ctx) => {
      if (event.toolName === 'bash' && !isSshRouted(pi.events)) {
        await captures.before(event.toolCallId, ctx);
      }
    });
    pi.on('tool_result', async (event, ctx) => {
      if (event.toolName === 'bash') {
        await captures.after(event.toolCallId, ctx);
      }
    });
    // Blocked calls never produce a result, so their entries end here.
    pi.on('agent_settled', () => captures.clear());
  }
  if (parent) {
    return;
  }
  installWorkspaceTrust(pi);
  pi.on('session_start', (_event, ctx) => {
    parents.set(ctx.sessionManager, pi);
  });
  pi.on('session_shutdown', (_event, ctx) => {
    parents.delete(ctx.sessionManager);
  });
  async function manual(ctx: ExtensionContext, args: string) {
    const selection = new Set<string>();
    if (args.trim()) {
      selection.add(relative(ctx.cwd, resolveToolPath(args.trim(), ctx.cwd)));
    } else {
      const changed = await changedFiles(
        ctx,
        ctx.signal ?? new AbortController().signal,
        sandbox?.shell(ctx),
      ).catch(() => []);
      const paths = [...new Set(changed.map((file) => file.path))];
      if (paths.length) {
        const confirmed = await openPageBrowser(ctx, (browser) => ({
          title: 'Checkpoint files',
          summary: 'Mark files with Space, then Tab to save.',
          vim: true,
          items: paths.map((path) => ({
            label: displayLabel(mask(path)),
            checked: () => selection.has(path),
            run() {
              if (selection.has(path)) {
                selection.delete(path);
              } else {
                selection.add(path);
              }
            },
          })),
          actions: [{ label: 'Save selected', run: () => browser.close(true) }],
        }));
        if (!confirmed) {
          return;
        }
      } else {
        const path = await ctx.ui.input('File to checkpoint');
        if (!path) {
          return;
        }
        selection.add(relative(ctx.cwd, resolveToolPath(path, ctx.cwd)));
      }
    }
    let count = 0;
    for (const path of selection) {
      try {
        const original = await capture(ctx, path);
        if (original.bytes === null) {
          throw new Error('File not found.');
        }
        await save(ctx, original, false);
        recordAction(ctx, 'checkpoint_manual', 'success');
        count++;
      } catch (error) {
        recordAction(ctx, 'checkpoint_manual', 'error');
        ctx.ui.notify(mask(`Skipped ${path}. ${String(error)}`), 'warning');
      }
    }
    ctx.ui.notify(`Saved ${count} file checkpoints.`, 'info');
  }
  async function browse(ctx: ExtensionContext, restore: boolean) {
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const rows: Array<{ id: string; label: string }> = [];
    for (const id of await store.list()) {
      try {
        const file = await store.load(id);
        const metadata = checkpointMetadata(id);
        if (!metadata) {
          continue;
        }
        const date = new Date(metadata.createdAt).toISOString();
        rows.push({
          id,
          label: displayLabel(
            mask(
              `${date} ${metadata.automatic ? 'auto' : 'manual'} ${file.path}`,
            ),
          ),
        });
      } catch {
        ctx.ui.notify('A damaged checkpoint was skipped.', 'warning');
      }
    }
    if (!rows.length) {
      ctx.ui.notify('No saved checkpoints in this workspace.', 'info');
      return;
    }
    const index = await chooseOptionIndex(
      ctx,
      restore ? 'Select a file to restore' : 'Preview saved checkpoint',
      rows.map((row, i) => `${i + 1} ${row.label}`),
    );
    const selected = index === undefined ? undefined : rows[index];
    if (!selected) {
      return;
    }
    const original = await store.load(selected.id);
    const current = await capture(ctx, original.path);
    const unchanged = current.digest === original.digest;
    const preview = unchanged
      ? 'File matches this checkpoint.'
      : mask(restorePreview(current, original));
    if (!restore) {
      const remove = await openPageBrowser(ctx, (browser) => ({
        title: 'Restore preview',
        text: preview,
        vim: true,
        actions: [
          { label: 'Close', run: () => browser.close() },
          { label: 'Delete checkpoint', run: () => browser.close(true) },
        ],
      }));
      if (
        remove &&
        (await confirmAction(ctx, {
          title: 'Delete this checkpoint?',
          body: selected.label,
          action: 'Delete checkpoint',
        }))
      ) {
        await store.remove(selected.id);
        ctx.ui.notify('Checkpoint deleted.', 'info');
      }
      return;
    }
    if (unchanged) {
      ctx.ui.notify(preview, 'info');
      return;
    }
    if (
      !(await confirmPreview(ctx, 'Restore this file?', preview, ctx.signal))
    ) {
      return;
    }
    try {
      await replace(ctx, current, original);
    } catch (error) {
      recordAction(ctx, 'checkpoint_restore', 'error');
      throw error;
    }
    recordAction(ctx, 'checkpoint_restore', 'success');
    ctx.ui.notify(
      'Checkpoint restored. The replaced version is saved as a checkpoint.',
      'info',
    );
  }
  async function replace(
    ctx: ExtensionContext,
    current: FileSnapshot,
    original: FileSnapshot,
    log = true,
  ) {
    const id = await save(ctx, current, false, log);
    if (sandbox) {
      await sandbox.file(
        'restore',
        { original, expected: current.digest },
        ctx.cwd,
        ctx,
        ctx.signal,
      );
    } else {
      await withFileMutationQueue(resolve(ctx.cwd, original.path), () =>
        restoreFile(ctx.cwd, original, current.digest, async () => {
          ctx.signal?.throwIfAborted();
        }),
      );
    }
    return id;
  }

  // Checkpoints of the versions the last rewind replaced, so /redo can bring
  // them back.
  let rewound: Array<string> = [];

  async function rewind(
    ctx: ExtensionContext,
    branch: ReadonlyArray<SessionEntry>,
    entryId: string | null,
  ) {
    rewound = [];
    const ids = firstCheckpoints(branch, entryId);
    if (!ids.length || ctx.mode !== 'tui' || !isTrustedWorkspace(ctx)) {
      return;
    }
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const files: Array<{ current: FileSnapshot; original: FileSnapshot }> = [];
    let missing = 0;

    ctx.ui.setStatus('checkpoint', 'Checking changed files');
    for (const id of ids) {
      try {
        const original = await store.load(id);
        const current = await capture(ctx, original.path);
        if (current.digest !== original.digest) {
          files.push({ current, original });
        }
      } catch {
        missing++;
      }
    }
    ctx.ui.setStatus('checkpoint', undefined);
    const lost = missing
      ? `${missing} changed files cannot be restored, because their checkpoint is gone or the file cannot be read.`
      : '';
    if (!files.length) {
      if (lost) {
        ctx.ui.notify(lost, 'warning');
      }
      return;
    }
    const selectedPaths = new Set(files.map(({ original }) => original.path));
    const selected = await openPageBrowser(ctx, (browser) => ({
      title: 'Select files to restore',
      summary: 'All files selected. Space toggles a file; Tab opens review.',
      badge: () => `${selectedPaths.size} selected`,
      vim: true,
      items: files.map(({ original }) => ({
        label: displayLabel(mask(original.path)),
        checked: () => selectedPaths.has(original.path),
        run() {
          if (selectedPaths.has(original.path)) {
            selectedPaths.delete(original.path);
          } else {
            selectedPaths.add(original.path);
          }
        },
      })),
      actions: [
        {
          label: 'Review selected files',
          run: () => browser.close(true),
        },
      ],
    }));
    if (!selected) {
      return;
    }
    const chosen = selectRewindFiles(files, selectedPaths);
    if (!chosen.length) {
      ctx.ui.notify('No files selected for restoration.', 'info');
      return;
    }
    const preview = [
      'These files changed after the point you selected. Restoring also replaces later changes to them by you or a command. The replaced versions are saved as checkpoints.',
      bash
        ? 'Changes that Bash made to ignored files, and changes from background jobs, are not captured and stay as they are.'
        : 'Changes that Bash made to other files are not captured and stay as they are.',
      lost,
      chosen
        .map(({ current, original }) => {
          const action =
            original.bytes === null
              ? 'Delete'
              : current.bytes === null
                ? 'Bring back'
                : 'Restore';
          return `${action} ${original.path}`;
        })
        .join('\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
    const confirmed = await queueUserDialog(ctx, () =>
      confirmPreview(
        ctx,
        `Restore ${chosen.length === 1 ? '1 file' : `${chosen.length} files`} to this point?`,
        mask(preview),
      ),
    );
    if (!confirmed) {
      return;
    }
    let restored = 0;
    for (const { current, original } of chosen) {
      try {
        rewound.push(await replace(ctx, current, original, false));
        recordAction(ctx, 'checkpoint_restore', 'success');
        restored++;
      } catch (error) {
        recordAction(ctx, 'checkpoint_restore', 'error');
        ctx.ui.notify(
          mask(`Did not restore ${original.path}. ${String(error)}`),
          'error',
        );
      }
    }
    ctx.ui.notify(`Restored ${restored} of ${chosen.length} files.`, 'info');
  }
  if (automatic) {
    const offer = (
      ctx: ExtensionContext,
      branch: ReadonlyArray<SessionEntry>,
      entryId: string | null,
    ) =>
      rewind(ctx, branch, entryId).catch((error: unknown) => {
        ctx.ui.notify(mask(String(error)), 'error');
      });

    pi.on('session_tree', async (event, ctx) => {
      if (event.oldLeafId !== null) {
        await offer(
          ctx,
          ctx.sessionManager.getBranch(event.oldLeafId),
          event.summaryEntry ? event.summaryEntry.parentId : event.newLeafId,
        );
      }
    });
    pi.on('session_before_fork', async (event, ctx) => {
      await offer(ctx, ctx.sessionManager.getBranch(), event.entryId);
    });
    installUndo();
  }

  async function restoreRewound(
    ctx: ExtensionContext,
    ids: ReadonlyArray<string>,
  ) {
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const files: Array<{ current: FileSnapshot; original: FileSnapshot }> = [];
    for (const id of ids) {
      try {
        const original = await store.load(id);
        const current = await capture(ctx, original.path);
        if (current.digest !== original.digest) {
          files.push({ current, original });
        }
      } catch {
        ctx.ui.notify('A file from before /undo cannot be read.', 'warning');
      }
    }
    if (!files.length) {
      return;
    }
    const confirmed = await queueUserDialog(ctx, () =>
      confirmPreview(
        ctx,
        `Restore ${files.length === 1 ? '1 file' : `${files.length} files`} to before /undo?`,
        mask(files.map(({ original }) => original.path).join('\n')),
      ),
    );
    if (!confirmed) {
      return;
    }
    let restored = 0;
    for (const { current, original } of files) {
      try {
        await replace(ctx, current, original, false);
        recordAction(ctx, 'checkpoint_restore', 'success');
        restored++;
      } catch (error) {
        recordAction(ctx, 'checkpoint_restore', 'error');
        ctx.ui.notify(
          mask(`Did not restore ${original.path}. ${String(error)}`),
          'error',
        );
      }
    }
    ctx.ui.notify(`Restored ${restored} of ${files.length} files.`, 'info');
  }

  function installUndo() {
    const redo: Array<{ leafId: string | null; files: Array<string> }> = [];
    // A new prompt or session makes the undone branch stale.
    pi.on('agent_start', () => {
      redo.length = 0;
    });
    pi.on('session_start', () => {
      redo.length = 0;
    });
    // Not queued as a dialog: navigation runs the rewind, which queues its own.
    pi.registerCommand('undo', {
      description: 'Undo the last prompt and restore the files it changed',
      async handler(_args, ctx) {
        if (!usable(ctx)) {
          return;
        }
        const prompt = ctx.sessionManager
          .getBranch()
          .findLast(
            (entry) =>
              entry.type === 'message' && entry.message.role === 'user',
          );
        if (!prompt) {
          ctx.ui.notify('Nothing to undo.', 'info');
          return;
        }
        const leafId = ctx.sessionManager.getLeafId();
        rewound = [];
        try {
          if (
            (await ctx.navigateTree(prompt.id, { summarize: false })).cancelled
          ) {
            return;
          }
        } catch (error) {
          ctx.ui.notify(mask(String(error)), 'error');
          return;
        }
        redo.push({ leafId, files: rewound });
        rewound = [];
        ctx.ui.notify(
          'Undid the last prompt. Use /redo to bring it back.',
          'info',
        );
      },
    });

    pi.registerCommand('redo', {
      description: 'Redo the last /undo',
      async handler(_args, ctx) {
        if (!usable(ctx)) {
          return;
        }
        const record = redo.pop();
        if (!record) {
          ctx.ui.notify('Nothing to redo.', 'info');
          return;
        }
        try {
          if (
            record.leafId !== null &&
            (await ctx.navigateTree(record.leafId, { summarize: false }))
              .cancelled
          ) {
            redo.push(record);
            return;
          }
          await restoreRewound(ctx, record.files);
        } catch (error) {
          ctx.ui.notify(mask(String(error)), 'error');
        }
      },
    });
  }
  for (const [command, description] of [
    ['checkpoint', 'Save a private snapshot of a workspace file'],
    ['checkpoints', 'Browse and delete saved file checkpoints'],
    ['restore', 'Preview and restore a selected file checkpoint'],
  ] as const) {
    pi.registerCommand(command, {
      description,
      async handler(args, ctx) {
        if (
          ctx.mode !== 'tui' ||
          !ctx.hasUI ||
          !ctx.isIdle() ||
          !isTrustedWorkspace(ctx)
        ) {
          ctx.ui.notify(
            'Use this command in an idle, trusted interactive workspace.',
            'warning',
          );
          return;
        }
        try {
          await queueUserDialog(ctx, () =>
            command === 'checkpoint'
              ? manual(ctx, args)
              : browse(ctx, command === 'restore'),
          );
        } catch (error) {
          ctx.ui.notify(mask(String(error)), 'error');
        }
      },
    });
  }
}
