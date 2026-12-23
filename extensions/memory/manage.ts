import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Sandbox } from '@devastion/lib/permissions';
import {
  confirmAction,
  displayLabel,
  queueUserDialog,
} from '@devastion/lib/ui';
import { recordAction } from '@devastion/telemetry';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import {
  linesInContext,
  memoryKey,
  memoryLine,
  selectionKey,
  selections,
  sessionKey,
  sessionMemories,
} from './session-entries.ts';
import type { Entry } from './session-entries.ts';
import {
  changeMemory,
  memoryMatchScore,
  searchMemories,
  workspaceRoot,
} from './sqlite-store.ts';

function findMemories(
  path: string,
  ctx: ExtensionContext,
  query: string,
): Array<Entry> {
  const session = sessionMemories(ctx)
    .map((item) => ({ item, score: memoryMatchScore(item.text, query) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
  return [...session, ...searchMemories(path, workspaceRoot(ctx.cwd), query)];
}

export function memoryManager(
  pi: ExtensionAPI,
  path: string,
  mask: (text: string) => string,
  sandbox?: Sandbox,
) {
  return async function manage(
    ctx: ExtensionContext,
    command: string,
    query: string,
    signal: AbortSignal,
  ) {
    const { ui } = ctx;
    const states = selections(ctx);
    const known = command === 'recall' ? linesInContext(ctx) : undefined;
    const choices = findMemories(path, ctx, query).filter(
      (item) =>
        !known ||
        (known.has(memoryLine(item, mask)) &&
          states.get(memoryKey(item)) !== 'dismissed'),
    );
    if (!choices.length) {
      ui.notify('No matching memories.', 'info');
      return;
    }
    const labels = choices.map(
      ({ id, text, scope }) =>
        `[${scope} ${id}] ${displayLabel(mask(text)).slice(0, 100)}`,
    );
    await queueUserDialog(ctx, async () => {
      signal.throwIfAborted();
      const label = await ui.select('Choose a memory', labels, { signal });
      if (!label || signal.aborted) {
        return;
      }
      const item = choices[labels.indexOf(label)];
      if (!item) {
        return;
      }
      const text = mask(item.text);
      const direct =
        command === 'edit'
          ? 'Edit'
          : command === 'forget'
            ? 'Forget'
            : command === 'export'
              ? 'Export'
              : undefined;
      const action =
        direct ??
        (await ui.select(
          text,
          [
            'Back',
            'Include in this branch',
            'Dismiss',
            'Edit',
            'Forget',
            'Export',
          ],
          { signal },
        ));
      if (signal.aborted) {
        return;
      }
      const operation =
        action === 'Export'
          ? 'memory_export'
          : action === 'Edit'
            ? 'memory_edit'
            : action === 'Forget'
              ? 'memory_forget'
              : undefined;
      let outcome: 'success' | 'cancelled' | 'error' = 'cancelled';
      try {
        if (action === 'Include in this branch') {
          pi.appendEntry(selectionKey, {
            key: memoryKey(item),
            state: 'included',
          });
          ui.notify(
            'Selected for recall within the configured budget.',
            'info',
          );
        } else if (action === 'Dismiss') {
          pi.appendEntry(selectionKey, {
            key: memoryKey(item),
            state: 'dismissed',
          });
          ui.notify(
            'Memory dismissed for this branch. A copy already in the conversation stays until compaction.',
            'info',
          );
        } else if (action === 'Export') {
          const name = await ui.input(
            'New JSON filename in this workspace',
            'memory.json',
            { signal },
          );
          if (!name || signal.aborted) {
            return;
          }
          if (!/^[a-z0-9_-]+\.json$/iu.test(name)) {
            throw new Error('Use a filename such as memory.json.');
          }
          const destination = join(ctx.cwd, name);
          if (
            !(await ui.confirm('Export memory?', `${text}\n\n${destination}`, {
              signal,
            })) ||
            signal.aborted
          ) {
            return;
          }
          const content =
            JSON.stringify({ scope: item.scope, text }, null, 2) + '\n';
          if (sandbox) {
            await sandbox.file(
              'write',
              { path: destination, content, exclusive: true },
              ctx.cwd,
              ctx,
              signal,
            );
          } else {
            await writeFile(destination, content, {
              flag: 'wx',
              mode: 0o600,
              signal,
            });
          }
          outcome = 'success';
          ui.notify('Memory exported.', 'info');
        } else if (action === 'Edit' || action === 'Forget') {
          const edited =
            action === 'Edit' ? await ui.editor('Edit memory', text) : null;
          if (edited === undefined || signal.aborted) {
            return;
          }
          const next = edited === null ? null : mask(edited);
          if (next !== null && !next.trim()) {
            throw new Error('Memory cannot be empty.');
          }
          if (
            !(await confirmAction(ctx, {
              title: `${action} ${item.scope} memory?`,
              body: next ?? text,
              action: next === null ? 'Forget memory' : 'Save memory',
              signal,
            })) ||
            signal.aborted
          ) {
            return;
          }
          if (item.scope === 'session') {
            pi.appendEntry(sessionKey, { id: item.id, text: next });
          } else {
            changeMemory(path, item, next);
          }
          outcome = 'success';
          ui.notify(
            next === null ? 'Memory forgotten.' : 'Memory saved.',
            'info',
          );
        }
      } catch (error) {
        if (!signal.aborted && outcome !== 'success') {
          outcome = 'error';
        }
        throw error;
      } finally {
        if (operation) {
          recordAction(ctx, operation, outcome);
        }
      }
    });
  };
}
