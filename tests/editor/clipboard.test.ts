import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getNativeClipboard } from '@earendil-works/pi-tui';
import { expect, test, vi } from 'vite-plus/test';
import { clipboard } from '../../extensions/editor/clipboard.ts';

vi.mock(import('@earendil-works/pi-tui'), { spy: true });

test.skipIf(process.platform === 'win32')(
  'a clipboard writer can leave an owner running and still finish the write',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'agent-clipboard-test-'));
    const output = join(directory, 'content');
    const pidfile = join(directory, 'owner');
    let owner: number | undefined;
    try {
      vi.stubEnv('PATH', directory);
      vi.stubEnv('WAYLAND_DISPLAY', 'test-wayland');
      vi.stubEnv('AGENT_TEST_CLIPBOARD_CONTENT', output);
      vi.stubEnv('AGENT_TEST_CLIPBOARD_OWNER', pidfile);
      const command = process.platform === 'darwin' ? 'pbcopy' : 'wl-copy';
      await writeFile(
        join(directory, command),
        `#!${process.execPath}
const { spawn } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
writeFileSync(process.env.AGENT_TEST_CLIPBOARD_CONTENT, readFileSync(0));
const owner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], {
  stdio: ['ignore', 1, 2],
});
writeFileSync(process.env.AGENT_TEST_CLIPBOARD_OWNER, String(owner.pid));
owner.unref();
`,
        { mode: 0o700 },
      );
      const notify = vi.fn();
      const result = await clipboard(notify).write({
        shape: 'char',
        parts: ['copied text'],
      });
      owner = Number(await readFile(pidfile, 'utf8'));
      expect(Number.isSafeInteger(owner) && owner > 0).toBe(true);
      process.kill(owner, 0);
      expect(result).toBe(true);
      expect(notify).not.toHaveBeenCalled();
      expect(await readFile(output, 'utf8')).toBe('copied text');
    } finally {
      if (owner && Number.isSafeInteger(owner) && owner > 0) {
        process.kill(owner, 'SIGTERM');
      }
      vi.unstubAllEnvs();
      await rm(directory, { recursive: true, force: true });
    }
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
