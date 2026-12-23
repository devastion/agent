import { spawnSync } from 'node:child_process';
import {
  copyFile,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';

const dist = join(import.meta.dirname, '../../dist');

// Importing pi from node_modules made every sandboxed file operation slow.
test('the bundled worker runs without node_modules', async () => {
  const directory = await realpath(
    await mkdtemp(join(tmpdir(), 'agent-worker-test-')),
  );
  try {
    const entries = await readdir(dist, { withFileTypes: true });
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(({ name }) => copyFile(join(dist, name), join(directory, name))),
    );
    const image =
      'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';
    await writeFile(
      join(directory, 'sample.png'),
      Buffer.from(image, 'base64'),
    );
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [join(directory, 'sandbox-worker.mjs')],
      {
        cwd: directory,
        encoding: 'utf8',
        input: JSON.stringify({
          name: 'read',
          args: { path: 'sample.png' },
          readOptions: {
            autoResizeImages: true,
            resizeOptions: { maxWidth: 2, maxHeight: 2 },
          },
        }),
      },
    );
    expect(stderr).toBe('');
    // Resizing also needs the WebAssembly file next to the worker.
    expect(stdout).toContain('displayed at 2x2');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
