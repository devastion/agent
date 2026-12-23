import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { hasErrorCode, isRecord } from '@devastion/lib/diagnostics';

const stashDirectory = join(homedir(), '.local', 'share', 'pi');
const stashPath = join(stashDirectory, 'prompt-stash.json');
const stashLock = join(stashDirectory, 'prompt-stash.lock.sqlite');
export const stashLimit = 30;
let stashPending: Promise<unknown> = Promise.resolve();

type Draft = { id: string; text: string; created: number };

export async function listStashedDrafts(): Promise<Array<Draft>> {
  let source: string;
  try {
    source = await readFile(stashPath, 'utf8');
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return [];
    }
    throw error;
  }
  const value: unknown = JSON.parse(source);
  if (!Array.isArray(value)) {
    throw new Error('Invalid prompt stash');
  }
  return value
    .flatMap((item: unknown) =>
      isRecord(item) &&
      typeof item['id'] === 'string' &&
      typeof item['text'] === 'string' &&
      typeof item['created'] === 'number'
        ? [{ id: item['id'], text: item['text'], created: item['created'] }]
        : [],
    )
    .slice(-stashLimit);
}

async function saveStashedDrafts(items: Array<Draft>) {
  const temporary = await mkdtemp(join(stashDirectory, '.prompt-stash-'));
  try {
    const file = join(temporary, 'drafts.json');
    await writeFile(file, JSON.stringify(items.slice(-stashLimit)) + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(file, stashPath);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function updateStash<T>(change: (items: Array<Draft>) => Promise<T>) {
  const result = stashPending.then(async () => {
    await mkdir(stashDirectory, { recursive: true, mode: 0o700 });
    using database = new DatabaseSync(stashLock);
    const deadline = performance.now() + 3000;
    while (true) {
      try {
        database.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if (!isRecord(error) || error['errcode'] !== 5) {
          throw error;
        }
        if (performance.now() >= deadline) {
          throw new Error('The prompt stash is locked.', { cause: error });
        }
        await pause(25);
      }
    }
    return await change(await listStashedDrafts());
  });
  stashPending = result.catch(() => undefined);
  return result;
}

export function stashDraft(text: string) {
  if (!text.trim()) {
    return Promise.resolve('empty' as const);
  }
  return updateStash(async (items) => {
    if (items.length >= stashLimit) {
      return 'full' as const;
    }
    const draft = {
      id: crypto.randomUUID().slice(0, 8),
      text,
      created: Date.now(),
    };
    items.push(draft);
    await saveStashedDrafts(items);
    return draft;
  });
}

export function consumeStashedDraft(
  id: string,
  accept: (draft: Draft) => boolean,
) {
  return updateStash(async (items) => {
    const index = items.findIndex((draft) => draft.id === id);
    const draft = items[index];
    if (!draft || !accept(draft)) {
      return;
    }
    items.splice(index, 1);
    await saveStashedDrafts(items);
  });
}
