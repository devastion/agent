import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';

const exec = promisify(execFile);
const library = new URL(
  '../../extensions/editor/prompt-actions.ts',
  import.meta.url,
).href;

test('separate CLI processes can add and consume drafts without losing updates', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-stash-test-'));
  const directory = join(home, '.local', 'share', 'pi');
  const path = join(directory, 'prompt-stash.json');
  function run(action: string, value: string) {
    return exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { stashDraft, consumeStashedDraft } = await import(${JSON.stringify(library)});
         if (process.argv[1] === 'stash') {
           await stashDraft(process.argv[2]);
         } else {
           await consumeStashedDraft(process.argv[2], () => true);
         }`,
        action,
        value,
      ],
      { env: { ...process.env, HOME: home, USERPROFILE: home } },
    );
  }
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(
      path,
      JSON.stringify([{ id: 'existing', text: 'old draft', created: 1 }]),
    );
    const texts = Array.from({ length: 10 }, (_, index) => `draft ${index}`);
    await Promise.all([
      run('consume', 'existing'),
      ...texts.map((text) => run('stash', text)),
    ]);
    const result: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(result)) {
      throw new Error('Expected the stash to contain a list of drafts');
    }
    const saved = result.flatMap((draft: unknown) =>
      isRecord(draft) && typeof draft['text'] === 'string'
        ? [draft['text']]
        : [],
    );
    expect(saved.sort()).toEqual(texts.sort());
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('a process can use the stash after a lock holder is killed', async () => {
  const home = await mkdtemp(join(tmpdir(), 'agent-stash-crash-test-'));
  const directory = join(home, '.local', 'share', 'pi');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  await mkdir(join(directory, 'prompt-stash.lock'), { recursive: true });
  const path = join(directory, 'prompt-stash.json');
  const existing = { id: 'existing', text: 'old draft', created: 1 };
  await writeFile(path, JSON.stringify([existing]));
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { writeSync } from 'node:fs';
       const { consumeStashedDraft } = await import(${JSON.stringify(library)});
       await consumeStashedDraft('existing', () => {
         writeSync(1, 'locked');
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
       });`,
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = once(child, 'exit');
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      exited.then(() => {
        throw new Error('The child exited before acquiring the stash lock.');
      }),
    ]);
    child.kill('SIGKILL');
    await exited;
    await exec(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { stashDraft } = await import(${JSON.stringify(library)});
         await stashDraft('new draft');`,
      ],
      { env },
    );
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([
      existing,
      expect.objectContaining({ text: 'new draft' }),
    ]);
  } finally {
    child.kill('SIGKILL');
    await exited;
    await rm(home, { recursive: true, force: true });
  }
});
