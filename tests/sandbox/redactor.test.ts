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
