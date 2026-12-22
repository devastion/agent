import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyToClipboard } from '@earendil-works/pi-coding-agent';
import { getNativeClipboard } from '@earendil-works/pi-tui';
import { expect, test, vi } from 'vite-plus/test';
import { clipboard } from '../../extensions/editor/clipboard.ts';

vi.mock(import('@earendil-works/pi-tui'), { spy: true });
vi.mock(import('@earendil-works/pi-coding-agent'), async (original) => ({
  ...(await original()),
  copyToClipboard: vi.fn(),
}));

const mask = (text: string) => text.replaceAll('hidden', '[masked]');

test.for([{ fails: false }, { fails: true }])(
  "writes masked text through pi's clipboard (fails=$fails)",
  async ({ fails }) => {
    // Never let the real function run: it would replace the user's clipboard.
    const copy = vi.mocked(copyToClipboard).mockImplementation(async () => {
      if (fails) {
        throw new Error('Clipboard unavailable');
      }
    });
    const notify = vi.fn();
    const result = await clipboard(notify, mask).write({
      shape: 'line',
      parts: ['copied', 'hidden'],
    });
    expect(copy).toHaveBeenCalledExactlyOnceWith('copied\n[masked]\n');
    expect(result).toBe(!fails);
    expect(notify).toHaveBeenCalledTimes(fails ? 1 : 0);
    copy.mockReset();
  },
);

test.skipIf(process.platform === 'win32').for([
  { commandFails: false, nativeFails: false },
  { commandFails: true, nativeFails: false },
  { commandFails: true, nativeFails: true },
])(
  'falls back to the native clipboard (local command exits=$commandFails, native fails=$nativeFails)',
  async ({ commandFails, nativeFails }) => {
    const directory = await mkdtemp(join(tmpdir(), 'agent-clipboard-test-'));
    const getText = vi.fn(async () => {
      if (nativeFails) {
        throw new Error('native clipboard failed');
      }
      return 'native clipboard text';
    });
    vi.mocked(getNativeClipboard).mockReturnValue({
      getText,
      getImage: async () => null,
    });
    try {
      vi.stubEnv('PATH', directory);
      vi.stubEnv('DISPLAY', ':99');
      vi.stubEnv('WAYLAND_DISPLAY', undefined);
      if (commandFails) {
        const command = process.platform === 'darwin' ? 'pbpaste' : 'xclip';
        await writeFile(
          join(directory, command),
          `#!${process.execPath}\nprocess.exitCode = 1;\n`,
          {
            mode: 0o700,
          },
        );
      }
      const notify = vi.fn();
      const register = await clipboard(notify).read();
      expect(getText).toHaveBeenCalledOnce();
      if (nativeFails) {
        expect(register).toBeUndefined();
        expect(notify).toHaveBeenCalledExactlyOnceWith(
          'Local text clipboard unavailable.',
        );
      } else {
        expect(register).toEqual({
          shape: 'char',
          parts: ['native clipboard text'],
        });
        expect(notify).not.toHaveBeenCalled();
      }
    } finally {
      vi.mocked(getNativeClipboard).mockRestore();
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
