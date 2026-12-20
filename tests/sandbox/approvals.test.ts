import type { Component } from '@earendil-works/pi-tui';
import { KeybindingsManager, TUI_KEYBINDINGS } from '@earendil-works/pi-tui';
import { expect, test, vi } from 'vite-plus/test';
import { requireApproval } from '../../extensions/sandbox/approvals.ts';
import type { Approval } from '../../extensions/sandbox/approvals.ts';
import { createTui, keys, plain, theme } from '../../lib/tests/ui/harness.ts';

async function openPreview(bindings = keys) {
  const tui = createTui(14);
  let component: Component | undefined;
  const confirm = vi.fn(async () => false);
  const ui: Approval['ui'] = {
    custom(factory) {
      return new Promise((resolve) => {
        void Promise.resolve(factory(tui, theme, bindings, resolve)).then(
          (view) => {
            component = view;
          },
        );
      });
    },
    notify: vi.fn(),
    confirm,
  };
  const command = Array.from(
    { length: 10 },
    (_, index) => `echo line ${index + 1}`,
  ).join('\n');
  const approval = requireApproval(
    'ask',
    { hasUI: true, mode: 'tui', ui },
    'Network access',
    command,
  );
  await vi.waitFor(() => expect(component).toBeDefined());

  const render = () => plain(component?.render(52) ?? []).join('\n');
  return {
    approval,
    confirm,
    render,
    press: (key: string) => component?.handleInput?.(key),
    invalidate: () => component?.invalidate(),
  };
}

test('terminal approval becomes available only on the last preview page', async () => {
  const { approval, confirm, render, press, invalidate } = await openPreview();
  let approved = false;
  const done = approval.then(() => {
    approved = true;
  });
  expect(render()).toContain('echo line 1');
  expect(render()).not.toContain('echo line 10');
  press('y');
  await Promise.resolve();
  expect(approved).toBe(false);
  press('\r');
  press('y');
  await Promise.resolve();
  expect(approved).toBe(false);
  expect(render()).toContain('echo line 10');
  invalidate();
  press('y');
  await Promise.resolve();
  expect(approved).toBe(false);
  expect(render()).toContain('echo line 10');
  press('y');
  await done;
  expect(approved).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});

test.each(['approve', 'decline'] as const)(
  'shows the active preview keys and lets the user %s',
  async (action) => {
    const bindings = new KeybindingsManager(TUI_KEYBINDINGS, {
      'tui.select.confirm': 'n',
      'tui.select.cancel': 'y',
    });
    const { approval, render, press } = await openPreview(bindings);
    expect(render()).toContain('n next   y decline');
    press('\r');
    expect(render()).toContain('echo line 1');
    press('n');
    const lastPage = render();
    expect(lastPage).toContain('echo line 10');
    expect(lastPage).toContain('a approve   y decline');
    if (action === 'approve') {
      press('a');
      await expect(approval).resolves.toBeUndefined();
    } else {
      press('y');
      await expect(approval).rejects.toThrow('Network access declined.');
    }
  },
);
