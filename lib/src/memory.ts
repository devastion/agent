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

export async function saveMemory(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  // Create the file with owner-only permissions before SQLite opens it.
  const file = await open(path, 'a', 0o600);
  await file.close();
  using database = new DatabaseSync(path, { timeout: 1000 });
  database.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
  database
    .prepare('INSERT INTO memories (text, created_at) VALUES (?, ?)')
    .run(text, Date.now());
}
