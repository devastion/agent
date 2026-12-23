import { describe, expect, it } from 'vite-plus/test';
import { digestOutput } from '../extensions/output-digest.ts';

const output = (count: number, line = (index: number) => `line ${index + 1}`) =>
  Array.from({ length: count }, (_, index) => line(index)).join('\n');

describe('digestOutput', () => {
  it('returns nothing when all lines were shown', () => {
    expect(digestOutput(output(100), 100)).toBeUndefined();
  });

  it('adds the start and errors from the omitted middle', () => {
    const text = output(5000, (index) =>
      index === 1199 ? 'error: cannot find module' : `line ${index + 1}`,
    );
    const digest = digestOutput(text, 2000);
    expect(digest).toContain('Start of the output (lines 1–30 of 5000):');
    expect(digest).toContain('line 1\n');
    expect(digest).toContain('line 30');
    expect(digest).not.toContain('line 31\n');
    expect(digest).toContain('L1200: error: cannot find module');
  });

  it('skips errors that are already in the shown end', () => {
    const text = output(5000, (index) =>
      index === 4999 ? 'FAIL last' : `line ${index + 1}`,
    );
    expect(digestOutput(text, 2000)).not.toContain('FAIL last');
  });

  it('caps error lines at 20', () => {
    const text = output(5000, (index) =>
      index >= 100 && index < 200 ? `Error ${index}` : `line ${index + 1}`,
    );
    const digest = digestOutput(text, 2000) ?? '';
    expect(digest.match(/^L\d+:/gmu)).toHaveLength(20);
  });

  it('cuts long lines', () => {
    const text = output(3000, () => 'x'.repeat(1000));
    const [, first] = (digestOutput(text, 2000) ?? '').split('\n');
    expect(first).toHaveLength(300);
  });
});
