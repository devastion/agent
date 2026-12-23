import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createEventBus } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';
import { captureFile } from '@devastion/lib';
import { expect, test, vi } from 'vite-plus/test';
import checkpoints from '../../extensions/checkpoints/index.ts';
import { checkpointStore } from '../../extensions/checkpoints/store.ts';
import { createOverlay, plain } from '../../lib/tests/ui/harness.ts';

const wait = async (overlay: ReturnType<typeof createOverlay>, text: string) =>
  vi.waitFor(() =>
    expect(plain(overlay.view?.render(80) ?? []).join('\n')).toContain(text),
  );

test('rewind restores only selected files and saves their replaced version', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rewind-test-'));
  const profile = join(root, 'profile');
  const workspace = join(root, 'workspace');
  const overlay = createOverlay(30);
  const notify = vi.fn();
  const status = vi.fn();
  const handlers = new Map<
    string,
    Array<(event: unknown, ctx: ExtensionContext) => void | Promise<void>>
  >();
  const api: object = {
    events: createEventBus(),
    on(
      name: string,
      handler: (event: unknown, ctx: ExtensionContext) => void | Promise<void>,
    ) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    registerTool: vi.fn(),
    registerCommand: vi.fn(),
  };
  let branch: Array<SessionEntry> = [];
  const context = {
    cwd: workspace,
    mode: 'tui',
    hasUI: true,
    signal: new AbortController().signal,
    isProjectTrusted: () => true,
    ui: { custom: overlay.custom, notify, setStatus: status },
    sessionManager: { getBranch: () => branch },
  };
  const emit = async (name: string, event: object = {}) => {
    for (const handler of handlers.get(name) ?? []) {
      // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- The fixture supplies the context members used by checkpoint rewind.
      await handler(event, context as unknown as ExtensionContext);
    }
  };

  try {
    vi.stubEnv('PI_CODING_AGENT_DIR', profile);
    const { mkdir } = await import('node:fs/promises');
    await mkdir(workspace);
    await writeFile(join(workspace, 'edited.txt'), 'original');
    const createdBefore = await captureFile(workspace, 'created.txt');
    const editedBefore = await captureFile(workspace, 'edited.txt');
    const store = await checkpointStore(profile, workspace);
    const createdId = await store.save(createdBefore, true, 20);
    const editedId = await store.save(editedBefore, true, 20);
    await writeFile(join(workspace, 'created.txt'), 'keep this file');
    await writeFile(join(workspace, 'edited.txt'), 'replacement');
    branch = [
      {
        id: 'target',
        parentId: null,
        type: 'message',
        timestamp: new Date(0).toISOString(),
        message: { role: 'user', content: 'target', timestamp: 0 },
      },
      ...[
        { id: createdId, path: 'created.txt' },
        { id: editedId, path: 'edited.txt' },
      ].map(({ id, path }) => ({
        id: `entry-${path}`,
        parentId: 'target',
        type: 'custom' as const,
        customType: 'agent:checkpoint',
        timestamp: new Date(1).toISOString(),
        data: { id, path, automatic: true },
      })),
    ];
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Stub only the event and registration methods used by checkpoints.
    checkpoints(api as ExtensionAPI);
    await emit('project_trust');
    await emit('session_start');
    const operation = emit('session_tree', {
      oldLeafId: 'old',
      newLeafId: 'target',
      summaryEntry: undefined,
    });
    await wait(overlay, 'Select files to restore');
    const press = (key: string) => {
      const view = overlay.view;
      if (!view?.handleInput) {
        throw new Error('Expected an interactive rewind overlay.');
      }
      view.handleInput(key);
    };
    press(' ');
    press('\u001b[B');
    press('\t');
    press('\r');
    await wait(overlay, 'Restore 1 file to this point?');
    const review = plain(overlay.view?.render(80) ?? []).join('\n');
    expect(review).toContain('Restore edited.txt');
    expect(review).not.toContain('Delete created.txt');
    // The dialog ignores approval until it has been quiet for 500 ms.
    await sleep(600);
    press('y');
    await operation;

    expect(await readFile(join(workspace, 'created.txt'), 'utf8')).toBe(
      'keep this file',
    );
    expect(await readFile(join(workspace, 'edited.txt'), 'utf8')).toBe(
      'original',
    );
    const added = (await store.list()).filter(
      (id) => id !== createdId && id !== editedId,
    );
    expect(added).toHaveLength(1);
    expect((await store.load(added[0]!)).path).toBe('edited.txt');
    expect(notify).toHaveBeenCalledWith('Restored 1 of 1 files.', 'info');
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
