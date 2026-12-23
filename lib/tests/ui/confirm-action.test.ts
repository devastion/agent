import { confirmAction } from '@devastion/lib/ui';
import { expect, test, vi } from 'vite-plus/test';
import { createOverlay, plain } from './harness.ts';

const enter = '\r';
const down = '\u001b[B';
const escape = '\u001b';
const pageDown = '\u001b[6~';

async function open(body = 'This cannot be undone.', signal?: AbortSignal) {
  const overlay = createOverlay(24);
  const result = confirmAction(
    { mode: 'tui', ui: { custom: overlay.custom, notify: vi.fn() } },
    { title: 'Delete it?', body, action: 'Delete it', signal },
  );
  await vi.waitFor(() => expect(overlay.view).toBeDefined());
  const screen = () => plain(overlay.view?.render(72) ?? []).join('\n');
  screen();
  return {
    result,
    screen,
    press(...keys: Array<string>) {
      for (const key of keys) {
        overlay.view?.handleInput?.(key);
        screen();
      }
    },
  };
}

test.for([
  { keys: [enter], confirmed: false },
  { keys: [escape], confirmed: false },
  { keys: [down, escape], confirmed: false },
  { keys: [down, enter], confirmed: true },
  { keys: [down, down, down, enter], confirmed: true },
])('$keys resolves to $confirmed', async ({ keys, confirmed }) => {
  const app = await open();
  app.press(...keys);
  await expect(app.result).resolves.toBe(confirmed);
});

test('a long body scrolls and keeps both choices on screen', async () => {
  const body = Array.from({ length: 60 }, (_, i) => `line ${i + 1}.`);
  const app = await open(body.join('\n'));
  expect(app.screen().split('\n').length).toBeLessThanOrEqual(20);
  expect(app.screen()).not.toContain('line 60.');
  expect(app.screen()).toContain('PgUp/PgDn scroll');
  app.press(pageDown, pageDown, pageDown, pageDown);
  expect(app.screen()).toContain('line 60.');
  expect(app.screen()).toContain('Cancel');
  expect(app.screen()).toContain('Delete it');
  app.press(escape);
  await expect(app.result).resolves.toBe(false);
});

test('aborting declines', async () => {
  const controller = new AbortController();
  const app = await open('Body', controller.signal);
  controller.abort();
  await expect(app.result).resolves.toBe(false);
});
