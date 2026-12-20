import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { readTextIfExists } from '@devastion/lib';

describe('readTextIfExists', () => {
  it('returns the file contents', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lib-fs-'));
    const path = join(dir, 'a.txt');
    writeFileSync(path, 'hello');
    return expect(readTextIfExists(path)).resolves.toBe('hello');
  });

  it('returns undefined for a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lib-fs-'));
    return expect(
      readTextIfExists(join(dir, 'missing.txt')),
    ).resolves.toBeUndefined();
  });

  it('rethrows other read failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lib-fs-'));
    return expect(readTextIfExists(dir)).rejects.toMatchObject({
      code: 'EISDIR',
    });
  });
});
