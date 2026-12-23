import { expect, test } from 'vite-plus/test';
import { exactRedactor } from '../../extensions/sandbox/redactor.ts';

test('exact redaction masks nested field names without overwriting existing fields', () => {
  const marker = 'fixture-marker';
  const redactor = exactRedactor([marker]);
  const source = { nested: { [marker]: marker } };
  const masked = redactor.data(source);
  expect(JSON.stringify(masked)).not.toContain(marker);
  expect(Object.values(masked.nested)).toContain(redactor.mask(marker));
  expect(source.nested[marker]).toBe(marker);
  expect(() =>
    redactor.data({
      nested: { [marker]: 'secret', [redactor.mask(marker)]: 'existing' },
    }),
  ).toThrow(/collision/iu);
});

test('exact redaction preserves structure and holds split secrets before emitting', () => {
  const redactor = exactRedactor(['é🌱 secret', 'secret-long', 'secret']);
  const chunks: Array<string> = [];
  const stream = redactor.stream((chunk) => chunks.push(chunk));
  for (const piece of [
    'before é',
    '🌱 se',
    'cret and sec',
    'ret-lo',
    'ng after',
  ]) {
    stream.push(piece);
  }
  stream.finish();
  expect(chunks.join('')).toBe(
    'before [REDACTED:EXACT] and [REDACTED:EXACT] after',
  );
  expect(
    redactor.data({ content: [{ text: 'a secret' }], details: { count: 2 } }),
  ).toEqual({
    content: [{ text: 'a [REDACTED:EXACT]' }],
    details: { count: 2 },
  });
});

test('a stream masks the same text as a whole string, however it is split', () => {
  const values = ['abab', 'ababc', 'bca', 'cab', 'a🌱b'];
  const redactor = exactRedactor(values);
  const letters = ['a', 'b', 'c', '🌱'];
  // A fixed sequence, so a failure repeats.
  let seed = 7;
  const next = (limit: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  for (let round = 0; round < 2000; round++) {
    const pieces = Array.from({ length: 1 + next(6) }, () =>
      Array.from({ length: next(5) }, () => letters[next(4)]).join(''),
    );
    let output = '';
    const stream = redactor.stream((chunk) => {
      output += chunk;
    });
    for (const piece of pieces) {
      stream.push(piece);
      // Text that could still become a value never leaves early.
      expect(redactor.mask(pieces.join('')).startsWith(output)).toBe(true);
    }
    stream.finish();
    expect(output, pieces.join('|')).toBe(redactor.mask(pieces.join('')));
  }
});

test('a stream emits a finished line without waiting for more output', () => {
  const chunks: Array<string> = [];
  const stream = exactRedactor(['a-very-long-private-value']).stream((chunk) =>
    chunks.push(chunk),
  );
  stream.push('Ready\n');
  expect(chunks).toEqual(['Ready\n']);
});
