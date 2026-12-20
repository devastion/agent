import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test, vi } from 'vite-plus/test';

import { samples } from '@devastion/lib/ui';

import { build, plain, title } from './harness.ts';

const directory = join(import.meta.dirname, '__pictures__');
const slug = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '');
const pictures = samples.map((sample) => ({
  name: title(sample),
  file: `${slug(sample.name)}.${slug(sample.state)}.txt`,
  sample,
}));

describe('pictures at 80 columns', () => {
  test.for(pictures)('$name', async ({ sample, file }) => {
    vi.stubEnv('PI_GLYPHS', 'unicode');
    const lines = plain(build(sample).component.render(80));
    await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
      join(directory, file),
    );
  });

  test('every picture belongs to a sample', () => {
    const files = new Set(pictures.map(({ file }) => file));
    expect(files.size).toBe(pictures.length);
    const kept = existsSync(directory) ? readdirSync(directory) : [];
    expect(
      kept.filter((file) => !files.has(file)),
      'Delete the pictures of samples that no longer exist.',
    ).toEqual([]);
  });
});
