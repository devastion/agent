import { expect, test } from 'vite-plus/test';
import { memoryDatabasePath } from '@devastion/lib';

test('prefers the configured path, then an absolute XDG data home, then the home default', () => {
  expect(memoryDatabasePath('/custom/memory.db', '/data', '/home')).toBe(
    '/custom/memory.db',
  );
  expect(memoryDatabasePath(null, '/data', '/home')).toBe(
    '/data/agent/memory.db',
  );
  for (const dataHome of ['', 'relative/data']) {
    expect(memoryDatabasePath(null, dataHome, '/home')).toBe(
      '/home/.local/share/agent/memory.db',
    );
  }
  expect(() => memoryDatabasePath('relative.db', '/data', '/home')).toThrow(
    'absolute',
  );
});
