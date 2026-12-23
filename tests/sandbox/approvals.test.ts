import type { Component } from '@earendil-works/pi-tui';
import { KeybindingsManager, TUI_KEYBINDINGS } from '@earendil-works/pi-tui';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { requireApproval } from '../../extensions/sandbox/approvals.ts';
import type { Approver } from '@devastion/lib';
import { createTui, keys, plain, theme } from '../../lib/tests/ui/harness.ts';

afterEach(() => {
  vi.useRealTimers();
});

const defaultCommand = Array.from(
  { length: 10 },
  (_, index) => `echo line ${index + 1}`,
).join('\n');

async function openPreview(bindings = keys, command = defaultCommand) {
  const tui = createTui(14);
  let component: Component | undefined;
  const confirm = vi.fn(async () => false);
  const ui: Approver['ui'] = {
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
  const approval = requireApproval(
    'ask',
    { hasUI: true, mode: 'tui', ui },
    'Network access',
    command,
  );
  await vi.waitFor(() => expect(component).toBeDefined());
  // The approval delay starts with the first frame.
  vi.useFakeTimers();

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
  vi.advanceTimersByTime(500);
  press('y');
  await Promise.resolve();
  expect(approved).toBe(false);
  expect(render()).toContain('echo line 10');
  vi.advanceTimersByTime(500);
  press('y');
  await done;
  expect(approved).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});

test('text typed for the prompt cannot approve a command', async () => {
  const { approval, render, press } = await openPreview(keys, 'rm -rf build');
  let approved = false;
  const done = approval.then(() => {
    approved = true;
  });
  render();
  for (const key of 'yes, try y') {
    press(key);
    render();
    vi.advanceTimersByTime(300);
  }
  await Promise.resolve();
  expect(approved).toBe(false);
  vi.advanceTimersByTime(200);
  render();
  press('y');
  await done;
  expect(approved).toBe(true);
});

test('decline works at once and stops the approval delay', async () => {
  const { approval, render, press } = await openPreview(keys, 'rm -rf build');
  render();
  expect(vi.getTimerCount()).toBe(1);
  const declined = expect(approval).rejects.toThrow('Network access declined.');
  press('\u001b');
  await declined;
  expect(vi.getTimerCount()).toBe(0);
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
      vi.advanceTimersByTime(500);
      press('a');
      await expect(approval).resolves.toBe('user');
    } else {
      press('y');
      await expect(approval).rejects.toThrow('Network access declined.');
    }
  },
);

test('approval requires an interactive decision when policy asks', async () => {
  const confirm = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const title = 'Network access';
  const details = 'example';
  const ui = { confirm };
  await expect(
    requireApproval('ask', { hasUI: false, ui }, title, details),
  ).rejects.toThrow('interactive approver');
  await expect(
    requireApproval('deny', { hasUI: true, ui }, title, details),
  ).rejects.toThrow('denied');
  await expect(
    requireApproval('allow', { hasUI: false, ui }, title, details),
  ).resolves.toBe('policy');
  await expect(
    requireApproval('ask', { hasUI: true, ui }, title, details),
  ).rejects.toThrow('declined');
  await expect(
    requireApproval('ask', { hasUI: true, ui }, title, details),
  ).resolves.toBe('user');
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('approval presents complete command text or rejects an oversized preview', async () => {
  const confirm = vi.fn().mockResolvedValue(true);
  const approver = { hasUI: true, ui: { confirm } };
  const command = 'a'.repeat(2044) + '\nend';
  await expect(
    requireApproval('ask', approver, 'Network access', command),
  ).resolves.toBe('user');
  expect(confirm).toHaveBeenCalledWith('Network access', command, {});
  await expect(
    requireApproval('ask', approver, 'Network access', command + ' tail'),
  ).rejects.toThrow('2,048 characters');
  expect(confirm).toHaveBeenCalledOnce();
});
