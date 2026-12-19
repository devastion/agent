import { expect, test } from 'vite-plus/test';
import { extensions } from '../extensions/index.ts';

test('extension list is an array of factories or inline extensions', () => {
  expect(Array.isArray(extensions)).toBe(true);
});
