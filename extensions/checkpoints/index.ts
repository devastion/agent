import { isUtf8 } from 'node:buffer';
import { access } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import {
  captureFile,
  installWorkspaceTrust,
  isTrustedWorkspace,
  isFileMutation,
  isSshRouted,
  pathInput,
  resolveToolPath,
  restoreFile,
  sessionMask,
  validSnapshot,
} from '@devastion/lib';
import { changedFiles } from './changes.ts';
import { firstCheckpoints, selectRewindFiles } from './rewind.ts';
import { checkpointMetadata, checkpointStore } from './store.ts';
import type { FileSnapshot, Sandbox } from '@devastion/lib';
import {
  choose,
  cleanText,
  confirmAction,
  confirmCommandPreview,
  displayLabel,
  openSkillBrowser,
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

/**
 * Finds the file Pi's edit tool would change. The tool also accepts other
 * spellings of a name, so run its own lookup and stop before it reads.
 */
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

async function captureThrough(
  sandbox: Sandbox | undefined,
  ctx: ExtensionContext,
  path: string,
  approver = ctx,
) {
  if (!sandbox) {
    return captureFile(ctx.cwd, path);
  }
  const file = await sandbox.file<unknown>(
    'snapshot',
    { path },
    ctx.cwd,
    approver,
    ctx.signal,
  );
  if (!validSnapshot(file.details) || file.details.path !== path) {
    throw new Error('Snapshot unavailable.');
  }
  return file.details;
}

/** Saves files before something other than a tool changes them. Returns those it could not save. */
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
        await captureThrough(sandbox, ctx, path),
        true,
        retention,
      );
      pi.appendEntry('agent:checkpoint', {
        id,
        path: cleanText(sessionMask(pi.events).mask(path)),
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

export default function checkpoints(
  pi: ExtensionAPI,
  sandbox?: Sandbox,
  {
    automatic = true,
    retention = 20,
  }: { automatic?: boolean; retention?: number } = {},
  parent?: ExtensionContext,
) {
  const mask = (value: string) => cleanText(sessionMask(pi.events).mask(value));
  const capture = (ctx: ExtensionContext, path: string) =>
    isSshRouted(pi.events)
      ? Promise.reject(new Error('Remote checkpoints are unavailable.'))
      : captureThrough(sandbox, ctx, path, parent ?? ctx);
  async function save(
    ctx: ExtensionContext,
    original: FileSnapshot,
    auto: boolean,
    log = true,
  ) {
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const id = await store.save(original, auto, retention);
    if (!log) {
      return;
    }
    const owner = parent ? parents.get(parent.sessionManager) : pi;
    owner?.appendEntry('agent:checkpoint', {
      id,
      path: mask(original.path),
      automatic: auto,
    });
  }
  if (automatic) {
    // Parallel preflight runs every tool_call before any sibling executes.
    // The sandbox sets the same mode on its own tool definitions.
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
      if (!isFileMutation(event.toolName)) {
        return;
      }
      const path = pathInput(event.input);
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
        const confirmed = await openSkillBrowser(ctx, (browser) => ({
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
    const index = await choose(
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
      const remove = await openSkillBrowser(ctx, (browser) => ({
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
      !(await confirmCommandPreview(
        ctx,
        'Restore this file?',
        preview,
        ctx.signal,
      ))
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
    // Keep the replaced version, so a restore can be undone.
    await save(ctx, current, false, log);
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
  }
  /** Offers to put files back as they were at an earlier entry of the branch. */
  async function rewind(
    ctx: ExtensionContext,
    branch: ReadonlyArray<SessionEntry>,
    entryId: string | null,
  ) {
    const ids = firstCheckpoints(branch, entryId);
    if (!ids.length || ctx.mode !== 'tui' || !isTrustedWorkspace(ctx)) {
      return;
    }
    const store = await checkpointStore(getAgentDir(), ctx.cwd);
    const files: Array<{ current: FileSnapshot; original: FileSnapshot }> = [];
    let missing = 0;
    // The sandbox needs about a second for each file.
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
    const selected = await openSkillBrowser(ctx, (browser) => ({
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
      'Changes that Bash made to other files are not captured and stay as they are.',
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
      confirmCommandPreview(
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
        // An entry here would look like a change made after the selected point.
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
    ctx.ui.notify(`Restored ${restored} of ${chosen.length} files.`, 'info');
  }
  if (automatic) {
    // Restoring must not stop the navigation or the fork.
    const offer = (
      ctx: ExtensionContext,
      branch: ReadonlyArray<SessionEntry>,
      entryId: string | null,
    ) =>
      rewind(ctx, branch, entryId).catch((error: unknown) => {
        ctx.ui.notify(mask(String(error)), 'error');
      });
    // Wait until Pi has moved, because the user can still cancel a summary.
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
