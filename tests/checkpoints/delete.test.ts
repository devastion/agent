import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEventBus } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  RegisteredCommand,
} from '@earendil-works/pi-coding-agent';
import { captureFile, installWorkspaceTrust } from '@devastion/lib';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import checkpoints from '../../extensions/checkpoints/index.ts';
import { checkpointStore } from '../../extensions/checkpoints/store.ts';
import { createOverlay, plain } from '../../lib/tests/ui/harness.ts';

const enter = '\r';
const down = '\u001b[B';

afterEach(() => vi.unstubAllEnvs());

test('deleting a checkpoint needs a deliberate choice', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'delete-test-'));
  const profile = join(dir.path, 'profile');
  const workspace = join(dir.path, 'workspace');
  vi.stubEnv('PI_CODING_AGENT_DIR', profile);
  await mkdir(workspace);
  await writeFile(join(workspace, 'notes.txt'), 'original');
  const store = await checkpointStore(profile, workspace);
  await store.save(await captureFile(workspace, 'notes.txt'), false, 20);

  const overlay = createOverlay(30);
  const commands = new Map<string, RegisteredCommand['handler']>();
  const handlers = new Map<
    string,
    Array<(event: object, context: object) => void | Promise<void>>
  >();
  const api = {
    events: createEventBus(),
    on(
      name: string,
      handler: (event: object, context: object) => void | Promise<void>,
    ) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    registerTool: vi.fn(),
    registerCommand(
      name: string,
      { handler }: Pick<RegisteredCommand, 'handler'>,
    ) {
      commands.set(name, handler);
    },
  };
  // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- Stub only the registrations used by checkpoints.
  const pi = api as unknown as ExtensionAPI;
  installWorkspaceTrust(pi);
  checkpoints(pi);
  const context = {
    cwd: workspace,
    mode: 'tui',
    hasUI: true,
    isIdle: () => true,
    isProjectTrusted: () => true,
    ui: {
      custom: overlay.custom,
      notify: vi.fn(),
      setStatus: vi.fn(),
      select: async (_title: string, options: Array<string>) => options[0],
    },
    sessionManager: { getBranch: () => [] },
  };
  for (const event of ['project_trust', 'session_start']) {
    for (const handler of handlers.get(event) ?? []) {
      await handler({}, context);
    }
  }

  const screen = () => plain(overlay.view?.render(80) ?? []).join('\n');
  const shows = (text: string) =>
    vi.waitFor(() => expect(screen()).toContain(text));
  const press = (key: string) => {
    overlay.view?.handleInput?.(key);
    screen();
  };
  async function remove(...keys: Array<string>) {
    const done = commands.get('checkpoints')?.(
      '',
      // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- Only the members used by the command are needed.
      context as unknown as ExtensionCommandContext,
    );
    await shows('Restore preview');
    press('\t');
    press(enter);
    await shows('Delete this checkpoint?');
    keys.forEach(press);
    await done;
  }

  await remove(enter);
  expect(await store.list()).toHaveLength(1);
  await remove(down, enter);
  expect(await store.list()).toHaveLength(0);
});
