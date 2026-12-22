import { existsSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function memoryDatabasePath(
  configuredPath: string | null | undefined,
  dataHome = process.env['XDG_DATA_HOME'],
  home = homedir(),
): string {
  if (configuredPath !== null && configuredPath !== undefined) {
    if (!isAbsolute(configuredPath)) {
      throw new Error('Memory database path must be absolute.');
    }
    return configuredPath;
  }
  const directory =
    dataHome && isAbsolute(dataHome) ? dataHome : join(home, '.local', 'share');
  return join(directory, 'agent', 'memory.db');
}

export interface SavedMemory {
  id: number;
  text: string;
  createdAt: number;
  scope: 'global' | 'project' | 'legacy';
  workspace: string | null;
}

function prepareDatabase(path: string) {
  const db = new DatabaseSync(path, { timeout: 1000 });
  try {
    const version = db.prepare('PRAGMA user_version').get()?.['user_version'];
    if (version === 1) {
      return db;
    }
    if (version !== 0) {
      throw new Error('Unsupported memory database version.');
    }
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('PRAGMA user_version').get()?.['user_version'] === 0) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS memories (
          id INTEGER PRIMARY KEY,
          text TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'legacy';
        ALTER TABLE memories ADD COLUMN workspace TEXT;
        CREATE INDEX memories_workspace ON memories(workspace);
        PRAGMA user_version=1;
      `);
      if (
        db.prepare("SELECT 1 FROM pragma_module_list WHERE name='fts5'").get()
      ) {
        db.exec(`
          CREATE VIRTUAL TABLE memory_search USING fts5(
            text, content='memories', content_rowid='id'
          );
          INSERT INTO memory_search(memory_search) VALUES ('rebuild');
          CREATE TRIGGER memory_add AFTER INSERT ON memories BEGIN
            INSERT INTO memory_search(rowid,text) VALUES (new.id,new.text);
          END;
          CREATE TRIGGER memory_remove AFTER DELETE ON memories BEGIN
            INSERT INTO memory_search(memory_search,rowid,text) VALUES ('delete',old.id,old.text);
          END;
          CREATE TRIGGER memory_update AFTER UPDATE ON memories BEGIN
            INSERT INTO memory_search(memory_search,rowid,text) VALUES ('delete',old.id,old.text);
            INSERT INTO memory_search(rowid,text) VALUES (new.id,new.text);
          END;
        `);
      }
    }
    db.exec('COMMIT');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function saveMemory(
  path: string,
  text: string,
  workspace: string | null = null,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const file = await open(path, 'a', 0o600);
  await file.close();
  using db = prepareDatabase(path);
  db.prepare(
    'INSERT INTO memories (text, created_at, scope, workspace) VALUES (?, ?, ?, ?)',
  ).run(text, Date.now(), workspace === null ? 'global' : 'project', workspace);
}

export function changeMemory(
  path: string,
  previous: SavedMemory,
  next: string | null,
) {
  using db = prepareDatabase(path);
  const where =
    'WHERE id=? AND workspace IS ? AND scope=? AND text=? AND created_at=?';
  const operation =
    next === null ? 'DELETE FROM memories' : 'UPDATE memories SET text=?';
  const result = db
    .prepare(`${operation} ${where}`)
    .run(
      ...(next === null ? [] : [next]),
      previous.id,
      previous.workspace,
      previous.scope,
      previous.text,
      previous.createdAt,
    );
  if (result.changes !== 1) {
    throw new Error('Memory changed. Review it again.');
  }
}

export function wordsIn(text: string): ReadonlyArray<string> {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function memoryMatchScore(text: string, query: string): number {
  const words = Array.from(new Set(wordsIn(query))).slice(0, 32);
  if (query && !words.length) {
    return 0;
  }
  if (!words.length) {
    return 1;
  }
  const terms = new Set(wordsIn(text));
  return words.filter((word) => terms.has(word)).length;
}

export function searchMemories(
  path: string,
  workspace: string,
  query = '',
  projectOnly = false,
): Array<SavedMemory> {
  if (!existsSync(path)) {
    return [];
  }
  const words = Array.from(new Set(wordsIn(query))).slice(0, 32);
  if (query && !words.length) {
    return [];
  }
  using db = prepareDatabase(path);
  const scope = projectOnly
    ? "workspace=? AND scope='project'"
    : '(workspace=? OR workspace IS NULL)';
  const fields =
    'SELECT id,text,created_at,scope,workspace FROM memories WHERE ';
  const indexed =
    words.length &&
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='memory_search'").get();
  const rows = indexed
    ? db
        .prepare(
          fields +
            scope +
            ' AND id IN (SELECT rowid FROM memory_search WHERE memory_search MATCH ?) ORDER BY created_at DESC, id DESC',
        )
        .all(workspace, words.map((word) => `"${word}"`).join(' OR '))
    : db
        .prepare(fields + scope + ' ORDER BY created_at DESC, id DESC')
        .all(workspace);
  const matches = rows.map(
    ({ id, text, scope, workspace, created_at }): SavedMemory => {
      if (
        typeof text !== 'string' ||
        typeof id !== 'number' ||
        typeof created_at !== 'number' ||
        (workspace !== null && typeof workspace !== 'string') ||
        (scope !== 'global' && scope !== 'project' && scope !== 'legacy')
      ) {
        throw new Error('Invalid memory record.');
      }
      return { id, text, createdAt: created_at, scope, workspace };
    },
  );
  if (!words.length) {
    return matches;
  }
  return matches
    .map((item) => ({ item, score: memoryMatchScore(item.text, query) }))
    .filter(({ score }) => indexed || score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}
