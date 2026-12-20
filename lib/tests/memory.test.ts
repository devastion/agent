import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  memoryDatabasePath,
  changeMemory,
  saveMemory,
  searchMemories,
} from '@devastion/lib';

import { expect, test } from 'vite-plus/test';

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

test('migrates existing records and maintains search across updates and removals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memory-db-'));
  try {
    const path = join(dir, 'memory.db');
    const db = new DatabaseSync(path);
    db.exec(
      "CREATE TABLE memories(id INTEGER PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL); INSERT INTO memories VALUES(42,'previous note',24)",
    );
    db.close();
    await saveMemory(path, 'new note', '/project');
    expect(searchMemories(path, '/other', 'note')).toEqual([
      {
        id: 42,
        text: 'previous note',
        createdAt: 24,
        workspace: null,
        scope: 'legacy',
      },
    ]);
    const item = searchMemories(path, '/project', 'note', true)[0];
    expect(item?.text).toBe('new note');
    if (!item) {
      throw new Error('Missing memory');
    }
    changeMemory(path, item, 'changed');
    expect(() => changeMemory(path, item, null)).toThrow('changed');
    expect(searchMemories(path, '/project', 'note', true)).toEqual([]);
    const changed = searchMemories(path, '/project', 'changed')[0];
    if (!changed) {
      throw new Error('Missing updated memory');
    }
    changeMemory(path, changed, null);
    expect(searchMemories(path, '/project', 'changed')).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('uses plain-text search for databases without a full-text index', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memory-db-'));
  try {
    const path = join(dir, 'memory.db');
    const db = new DatabaseSync(path);
    db.exec(`
 CREATE TABLE memories(id INTEGER PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL, scope TEXT NOT NULL, workspace TEXT);
 PRAGMA user_version=1;
 `);
    db.close();
    await saveMemory(path, 'Prefer native SQLite tooling', '/project');
    await saveMemory(path, 'Use immutable paths', '/project');
    expect(searchMemories(path, '/project', 'sqlite "query"')).toMatchObject([
      { text: 'Prefer native SQLite tooling' },
    ]);
    expect(searchMemories(path, '/project', '!!!')).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rejects unknown schema versions and leaves rows intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memory-db-'));
  try {
    const path = join(dir, 'memory.db');
    const db = new DatabaseSync(path);
    db.exec(
      "PRAGMA user_version=10; CREATE TABLE memories(text TEXT); INSERT INTO memories VALUES ('old')",
    );
    expect(() => searchMemories(path, '/project')).toThrow('Unsupported');
    expect(db.prepare('SELECT * FROM memories').get()).toEqual({ text: 'old' });
    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
