import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  RegisteredCommand,
} from '@earendil-works/pi-coding-agent';
import { installWorkspaceTrust } from '@devastion/lib';
import { expect, test, vi } from 'vite-plus/test';
import { createApprovalState } from '../../extensions/sandbox/approval-state.ts';
import { sandboxCommandsExtension } from '../../extensions/sandbox/commands-extension.ts';
import type { SandboxConfiguration } from '../../extensions/sandbox/configuration.ts';
import {
  emptyOverrides,
  loadOverrides,
  mergePolicy,
  saveOverrides,
} from '../../extensions/sandbox/overrides.ts';
import { parsePolicy } from '../../extensions/sandbox/policy.ts';
import { createOverlay, plain } from '../../lib/tests/ui/harness.ts';
import { policyFixture } from './fixture.ts';

const enter = '\r';
const down = '\u001b[B';
const macos = test.skipIf(process.platform !== 'darwin');

async function harness(agentDir: string) {
  const basePolicy = parsePolicy({ ...policyFixture, switchableDefault: 'on' });
  const overrides = { ...emptyOverrides(), deniedPaths: ['/user'] };
  await saveOverrides(agentDir, overrides, emptyOverrides());
  const configuration: SandboxConfiguration = {
    agentDir,
    args: [],
    policyPath: '/immutable/policy.json',
    basePolicy,
    policy: mergePolicy(basePolicy, overrides),
    overrides,
    active: true,
    switchingAllowed: true,
    overridesPath: join(agentDir, 'sandbox-overrides.json'),
  };
  const approvals = createApprovalState();
  const commands = new Map<string, RegisteredCommand['handler']>();
  const handlers = new Map<
    string,
    Array<(event: object, context: object) => void>
  >();
  const api = {
    registerCommand(
      name: string,
      { handler }: Pick<RegisteredCommand, 'handler'>,
    ) {
      commands.set(name, handler);
    },
    on(name: string, handler: (event: object, context: object) => void) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
  };
  // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- Only registration is needed.
  const pi = api as unknown as ExtensionAPI;
  installWorkspaceTrust(pi);
  sandboxCommandsExtension(undefined, approvals, configuration, true)(pi);
  const overlay = createOverlay(30);
  const context = {
    cwd: agentDir,
    mode: 'tui',
    hasUI: true,
    isProjectTrusted: () => true,
    isIdle: () => true,
    ui: { custom: overlay.custom, notify: vi.fn(), setStatus: vi.fn() },
  };
  for (const event of ['project_trust', 'session_start']) {
    for (const handler of handlers.get(event) ?? []) {
      handler({}, context);
    }
  }
  const draw = () => plain(overlay.view?.render(80) ?? []).join('\n');
  return {
    approvals,
    saved: () => loadOverrides(agentDir),
    async answer(name: string, args: string, ...keys: Array<string>) {
      const done = commands.get(name)?.(
        args,
        // oxlint-disable-next-line quality/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- Only the members used by the commands are needed.
        context as unknown as ExtensionCommandContext,
      );
      await vi.waitFor(() => expect(overlay.view).toBeDefined());
      const screen = draw();
      for (const key of keys) {
        overlay.view?.handleInput?.(key);
        draw();
      }
      await done;
      return screen;
    },
  };
}

test('YOLO needs a deliberate choice', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'confirm-'));
  const app = await harness(dir.path);
  expect(await app.answer('yolo', 'on', enter)).toContain('Enable YOLO?');
  expect(app.approvals.enabled).toBe(false);
  await app.answer('yolo', 'on', down, enter);
  expect(app.approvals.enabled).toBe(true);
});

macos('changing the sandbox mode needs a deliberate choice', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'confirm-'));
  const app = await harness(dir.path);
  expect(await app.answer('sandbox', 'off', enter)).toContain(
    'Set sandbox off?',
  );
  expect(app.saved().mode).toBeNull();
  await app.answer('sandbox', 'off', down, enter);
  expect(app.saved().mode).toBe('off');
});

macos('resetting sandbox overrides needs a deliberate choice', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'confirm-'));
  const app = await harness(dir.path);
  expect(await app.answer('sandbox', 'reset', enter)).toContain('/user');
  expect(app.saved().deniedPaths).toEqual(['/user']);
  await app.answer('sandbox', 'reset', down, enter);
  expect(app.saved().deniedPaths).toEqual([]);
});
