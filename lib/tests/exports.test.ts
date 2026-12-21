import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const root = join(import.meta.dirname, '..');

describe('@devastion/lib exports', () => {
  it('keeps only the root and UI package entry points', async () => {
    const manifest: unknown = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    );
    if (
      typeof manifest !== 'object' ||
      manifest === null ||
      !('exports' in manifest) ||
      typeof manifest.exports !== 'object' ||
      manifest.exports === null
    ) {
      throw new Error('Library package manifest has no exports object');
    }
    expect(manifest).toMatchObject({
      private: true,
      exports: { '.': './src/index.ts', './ui': './src/ui/index.ts' },
    });
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './ui']);
  });

  it('exports shared helpers and keeps UI exports in the UI entry point', async () => {
    const shared = await import('@devastion/lib');
    const ui = await import('@devastion/lib/ui');
    expect(shared).toHaveProperty('readTextIfExists');
    expect(shared).toHaveProperty('pathInput');
    expect(ui).toHaveProperty('frame');
    expect(ui).toHaveProperty('overlay');
    expect(ui).toHaveProperty('samples');
    expect(ui).toHaveProperty('createPreview');
    expect(ui).toHaveProperty('openNeovim');
    expect(shared).not.toHaveProperty('createPreview');
    expect(shared).not.toHaveProperty('openNeovim');
  });
});
