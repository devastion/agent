import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';
import { captureFile } from '@devastion/lib/files';
import { checkpointStore } from '../../extensions/checkpoints/snapshot-store.ts';

const hour = 60 * 60 * 1000;
// The store keeps a module-level timestamp, so every test starts later than
// the previous one.
let clock = Date.UTC(2100, 0, 1);

let base: string;
let workspace: string;
let store: Awaited<ReturnType<typeof checkpointStore>>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 1000 * hour;
  vi.setSystemTime(clock);
  base = await realpath(await mkdtemp(join(tmpdir(), 'agent-retention-')));
  workspace = join(base, 'workspace');
  await mkdir(workspace);
  store = await checkpointStore(join(base, 'profile'), workspace);
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});

function advance(ms: number) {
  clock += ms;
  vi.setSystemTime(clock);
}

async function save(path: string, content: string, automatic = true) {
  await writeFile(join(workspace, path), content);
  return store.save(await captureFile(workspace, path), automatic, 2);
}

describe.skipIf(process.platform === 'win32')('checkpoint retention', () => {
  it('keeps the newest automatic checkpoints and the first one of the day', async () => {
    const ids: Array<string> = [];
    for (const version of ['v1', 'v2', 'v3', 'v4', 'v5']) {
      ids.push(await save('a.md', version));
      advance(hour);
    }

    expect(await store.list()).toEqual([ids[4], ids[3], ids[0]]);
    expect((await store.load(ids[0]!)).bytes).toBe(
      Buffer.from('v1').toString('base64'),
    );
  });

  it('keeps the first checkpoint of each file', async () => {
    const ids: Array<string> = [];
    for (const [path, version] of [
      ['a.md', 'a1'],
      ['b.md', 'b1'],
      ['a.md', 'a2'],
      ['b.md', 'b2'],
      ['a.md', 'a3'],
      ['b.md', 'b3'],
    ] as const) {
      ids.push(await save(path, version));
      advance(hour);
    }

    expect(await store.list()).toEqual([ids[5], ids[4], ids[1], ids[0]]);
  });

  it('drops a first checkpoint once it is older than 24 hours', async () => {
    const old = await save('a.md', 'v1');
    advance(25 * hour);
    const second = await save('a.md', 'v2');
    const third = await save('a.md', 'v3');
    const fourth = await save('a.md', 'v4');

    expect(await store.list()).toEqual([fourth, third, second]);
    expect(await store.list()).not.toContain(old);
  });

  it('keeps a first checkpoint that is just under 24 hours old', async () => {
    const first = await save('a.md', 'v1');
    advance(24 * hour - 1000);
    await save('a.md', 'v2');
    await save('a.md', 'v3');
    await save('a.md', 'v4');

    expect(await store.list()).toContain(first);
  });

  it('never prunes manual checkpoints', async () => {
    const manual = await save('a.md', 'kept', false);
    advance(48 * hour);
    for (const version of ['v1', 'v2', 'v3', 'v4']) {
      await save('a.md', version);
      advance(hour);
    }

    const ids = await store.list();
    expect(ids).toContain(manual);
    expect(ids.filter((id) => id.includes('-auto-'))).toHaveLength(3);
  });

  it('does not count manual checkpoints toward retention', async () => {
    await save('a.md', 'old1');
    await save('a.md', 'old2');
    advance(25 * hour);
    const manuals = [
      await save('a.md', 'm1', false),
      await save('a.md', 'm2', false),
      await save('a.md', 'm3', false),
    ];
    const autos = [await save('a.md', 'v1'), await save('a.md', 'v2')];

    expect(await store.list()).toEqual([...manuals, ...autos].reverse());
  });
});
