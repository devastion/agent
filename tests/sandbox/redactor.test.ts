import { describe, expect, it } from 'vite-plus/test';
import { exactRedactor } from '../../extensions/sandbox/redactor.ts';

// Derive the marker instead of spelling it out, so the expected text
// follows the source of truth.
const marker = exactRedactor(['m']).mask('m');
const values = ['alpha-123', 'alpha-123456', 'AAAB', 'ABCC', 'xyzzy'];
const sample = 'start alpha-123456 mid alpha-12 AAABCC xyzzxyzzy end';

function streamed(
  secrets: ReadonlyArray<string>,
  chunks: ReadonlyArray<string>,
) {
  const out: Array<string> = [];
  const stream = exactRedactor(secrets).stream((text) => out.push(text));
  for (const chunk of chunks) {
    stream.push(chunk);
  }
  stream.finish();
  return out;
}

function splitAt(text: string, points: ReadonlyArray<number>) {
  const chunks: Array<string> = [];
  let start = 0;
  for (const point of points) {
    chunks.push(text.slice(start, point));
    start = point;
  }
  chunks.push(text.slice(start));
  return chunks;
}

describe('exactRedactor mask', () => {
  it('uses an exact-match marker', () => {
    expect(marker).toMatch(/^\[\w+:EXACT\]$/u);
  });

  it('masks the longer of two overlapping values in full', () => {
    const { mask } = exactRedactor(values);
    expect(mask(sample)).toBe(
      `start ${marker} mid alpha-12 ${marker}CC xyzz${marker} end`,
    );
  });

  it('ignores empty values and leaves text alone without values', () => {
    expect(exactRedactor(['']).mask('plain')).toBe('plain');
    expect(exactRedactor([]).mask('plain')).toBe('plain');
  });

  it('treats values as literal text, not patterns', () => {
    const { mask } = exactRedactor(['a.c']);
    expect(mask('abc a.c')).toBe(`abc ${marker}`);
  });
});

describe('exactRedactor stream', () => {
  it('matches mask() for every single split point', () => {
    const expected = exactRedactor(values).mask(sample);
    for (let point = 0; point <= sample.length; point++) {
      expect(streamed(values, splitAt(sample, [point])).join('')).toBe(
        expected,
      );
    }
  });

  it('matches mask() for every pair of split points', () => {
    const expected = exactRedactor(values).mask(sample);
    for (let first = 0; first <= sample.length; first++) {
      for (let second = first; second <= sample.length; second++) {
        expect(
          streamed(values, splitAt(sample, [first, second])).join(''),
        ).toBe(expected);
      }
    }
  });

  it('never emits a fragment of a value split across chunks', () => {
    const out = streamed(['alpha-123456'], ['log alpha-', '123', '456 done']);
    expect(out.join('')).toBe(`log ${marker} done`);
    for (const chunk of out) {
      expect(chunk).not.toMatch(/alpha-|123|456/u);
    }
  });

  it('flushes a held tail when the stream finishes', () => {
    const out = streamed(['alpha-123456'], ['ends with alpha-12']);
    expect(out.join('')).toBe('ends with alpha-12');
    expect(out.at(-1)).toBe('alpha-12');
  });

  it('emits text one character at a time without losing the end', () => {
    const expected = exactRedactor(values).mask(sample);
    expect(streamed(values, sample.split('')).join('')).toBe(expected);
  });

  it('does not split a surrogate pair across emitted chunks', () => {
    const out = streamed(['hidden'], ['a\uD83D', '\uDE00b']);
    expect(out.join('')).toBe('a\u{1F600}b');
    for (const chunk of out) {
      expect(chunk.isWellFormed()).toBe(true);
    }
  });
});

describe('exactRedactor data', () => {
  it('masks nested strings and field names without changing the input', () => {
    const { data } = exactRedactor(['alpha-123']);
    const input = {
      header: 'Value alpha-123',
      list: ['alpha-123', 4, null],
      nested: { 'alpha-123': true },
      bytes: new Uint8Array([1, 2]),
      empty: {},
    };
    const output = data(input);
    expect(output).toEqual({
      header: `Value ${marker}`,
      list: [marker, 4, null],
      nested: { [marker]: true },
      bytes: new Uint8Array([1, 2]),
      empty: {},
    });
    expect(input.header).toBe('Value alpha-123');
    expect(output.bytes).toBe(input.bytes);
  });

  it('rejects field names that collide after masking', () => {
    const { data } = exactRedactor(['alpha-123']);
    expect(() => data({ 'alpha-123': 1, [marker]: 2 })).toThrow(
      'Exact redaction field-name collision.',
    );
    expect(() => data({ a: { 'x-alpha-123': 1, [`x-${marker}`]: 2 } })).toThrow(
      'Exact redaction field-name collision.',
    );
  });

  it('copies cycles once', () => {
    const { data } = exactRedactor(['alpha-123']);
    const input: { name: string; self?: unknown } = { name: 'alpha-123' };
    input.self = input;
    const output = data(input);
    expect(output.name).toBe(marker);
    expect(output.self).toBe(output);
  });

  it('returns the input unchanged without values', () => {
    const input = { a: 'b' };
    expect(exactRedactor([]).data(input)).toBe(input);
  });
});
