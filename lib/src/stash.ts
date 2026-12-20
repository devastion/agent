import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';

import { readTextIfExists } from './fs.ts';
import { isRecord } from './record.ts';

const directory = join(homedir(), '.local', 'share', 'pi');
const path = join(directory, 'prompt-stash.json');
const lock = join(directory, 'prompt-stash.lock.sqlite');
const limit = 30;
let pending: Promise<unknown> = Promise.resolve();

export type Draft = { id: string; text: string; created: number };

async function load(): Promise<Array<Draft>> {
  const source = await readTextIfExists(path);
  if (source === undefined) {
    return [];
  }
  const value: unknown = JSON.parse(source);
  if (!Array.isArray(value)) {
    throw new Error('Invalid prompt stash');
  }
  return value
    .flatMap((item: unknown) => {
      if (
        !isRecord(item) ||
        typeof item['id'] !== 'string' ||
        typeof item['text'] !== 'string' ||
        typeof item['created'] !== 'number'
      ) {
        return [];
      }
      return [{ id: item['id'], text: item['text'], created: item['created'] }];
    })
    .slice(-limit);
}

async function save(items: Array<Draft>) {
  const temporary = await mkdtemp(join(directory, '.prompt-stash-'));
  try {
    const file = join(temporary, 'drafts.json');
    await writeFile(file, JSON.stringify(items.slice(-limit)) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(file, path);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function newDraft(text: string): Draft {
  return { id: crypto.randomUUID().slice(0, 8), text, created: Date.now() };
}

export function listStashedDrafts() {
  return load();
}

async function lockStash(database: DatabaseSync) {
  const deadline = performance.now() + 3000;
  while (true) {
    try {
      database.exec('BEGIN IMMEDIATE');
      return;
    } catch (error) {
      const sqliteBusy = 5;
      if (!isRecord(error) || error['errcode'] !== sqliteBusy) {
        throw error;
      }
      if (performance.now() >= deadline) {
        throw new Error('The prompt stash is locked.', { cause: error });
      }
      await pause(25);
    }
  }
}

function update<T>(change: (items: Array<Draft>) => Promise<T>) {
  const result = pending.then(async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    // The database holds only the lock. Closing it or exiting releases the
    // transaction, and the stash keeps its existing JSON format.
    using database = new DatabaseSync(lock);
    await lockStash(database);
    return await change(await load());
  });
  pending = result.catch(() => undefined);
  return result;
}

export function stashDraft(text: string) {
  if (!text.trim()) {
    return Promise.resolve(undefined);
  }
  return update(async (items) => {
    const draft = newDraft(text);
    items.push(draft);
    await save(items);
    return draft;
  });
}

export function consumeStashedDraft(
  id: string,
  accept: (draft: Draft) => boolean,
) {
  return update(async (items) => {
    const index = items.findIndex((draft) => draft.id === id);
    const draft = items[index];
    if (!draft || !accept(draft)) {
      return;
    }
    items.splice(index, 1);
    await save(items);
  });
}
