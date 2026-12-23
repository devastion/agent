import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { isRecord, startServer } from '@devastion/lib';
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test';
import { applyEdits, uniqueReplacements } from '../extensions/code/edits.ts';
import {
  findSymbol,
  messageText,
  newErrors,
} from '../extensions/code/results.ts';
import { languageOf, LanguageServers } from '../extensions/code/servers.ts';
import { createSandbox } from '../extensions/sandbox/runtime.ts';
import { localAgent } from './harness/agent-cli.ts';
import { worker, workspace } from './sandbox/macos-fixture.ts';

const signal = () => AbortSignal.timeout(15_000);
const math =
  'export function double(value: number): number {\n  return value * 2;\n}\n';
const main =
  "// double is defined elsewhere\nimport { double } from './math.ts';\n\nexport const four: number = double(2);\nexport const six: number = double(3);\n";

async function writeProject(cwd: string) {
  await mkdir(join(cwd, 'src'), { recursive: true });
  await mkdir(join(cwd, 'node_modules'), { recursive: true });
  await symlink(
    await realpath(join(import.meta.dirname, '../node_modules/typescript')),
    join(cwd, 'node_modules/typescript'),
  );
  await writeFile(
    join(cwd, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        types: [],
      },
      include: ['src'],
    }),
  );
  await writeFile(join(cwd, 'src/math.ts'), math);
  await writeFile(join(cwd, 'src/main.ts'), main);
}

async function createProject() {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'agent-code-')));
  await writeProject(cwd);
  const start = vi.fn((program: string, args: ReadonlyArray<string>) =>
    startServer(program, args, { cwd }),
  );
  const servers = new LanguageServers(cwd, start);
  onTestFinished(async () => {
    servers.close();
    await rm(cwd, { recursive: true, force: true });
  });
  return { cwd, servers, start };
}

const position = (line: number, character: number) => ({ line, character });

const renamed = (line: number, start: number, end: number) => ({
  range: { start: position(line, start), end: position(line, end) },
  newText: 'renamed',
});

const problem = (message: string, line: number, severity: 1 | 2 = 1) => ({
  message,
  severity,
  range: { start: position(line, 0), end: position(line, 1) },
});

describe('edit conversion', () => {
  test('applies edits by position and keeps line endings', () => {
    expect(
      applyEdits('foo + foo\r\nfoo\r\n', [
        renamed(0, 0, 3),
        renamed(1, 0, 3),
        renamed(0, 6, 9),
      ]),
    ).toBe('renamed + renamed\r\nrenamed\r\n');
  });

  test('gives repeated lines enough context to be unique', () => {
    const before = 'a\nfoo();\nb\nfoo();\nc\n';
    const after = 'a\nbar();\nb\nbar();\nc\n';
    const edits = uniqueReplacements(before, after);
    let result = before;
    for (const { oldText, newText } of edits) {
      expect(before.split(oldText)).toHaveLength(2);
      result = result.replace(oldText, newText);
    }
    expect(result).toBe(after);
  });

  test('treats text that the edit tool folds as repeated', () => {
    const [edit] = uniqueReplacements(
      "say('foo')\nx\nsay(\u2018foo\u2019)\n",
      "say('bar')\nx\nsay(\u2018foo\u2019)\n",
    );
    expect(edit?.oldText).toBe("say('foo')\nx");
  });

  test('refuses a change in the number of lines', () => {
    expect(() => uniqueReplacements('a', 'a\nb')).toThrow('add or remove');
  });
});

test('finds whole names in the characters of each language', () => {
  expect(
    findSymbol('foobar foo\n$foo foo', 'foo', { language: 'typescript' }),
  ).toEqual([position(0, 7), position(1, 5)]);
  expect(findSymbol("foo-bar foo' foo", 'foo', { language: 'nix' })).toEqual([
    position(0, 13),
  ]);
  expect(findSymbol('foo\nfoo', 'foo', { language: 'nix', line: 2 })).toEqual([
    position(1, 0),
  ]);
});

test('reports only errors the edit added, also when lines moved', () => {
  expect(
    newErrors(
      [problem('old', 1)],
      [
        problem('old', 5),
        problem('old', 9),
        problem('new', 2),
        problem('hint', 3, 2),
      ],
    ).map(({ message, range }) => [message, range.start.line]),
  ).toEqual([
    ['old', 9],
    ['new', 2],
  ]);
});

test('knows the language of a file', () => {
  expect(languageOf('a/b.tsx')).toBe('typescript');
  expect(languageOf('flake.nix')).toBe('nix');
  expect(languageOf('constructor')).toBeUndefined();
});

test('starts one server and tells it about changes on disk', async () => {
  const { cwd, servers, start } = await createProject();
  const path = join(cwd, 'src/main.ts');
  const check = () =>
    servers.use('typescript', signal(), async (client) => {
      await client.show(path, 'typescript', main);
      return client.diagnostics(path, signal());
    });
  await expect(check()).resolves.toEqual([]);
  await writeFile(
    join(cwd, 'src/math.ts'),
    math.replace('value: number', 'value: string'),
  );
  await vi.waitFor(async () => expect(await check()).toHaveLength(2), {
    timeout: 5000,
  });
  // A replaced file looks like a new one to the watcher.
  await rm(join(cwd, 'src/math.ts'));
  await writeFile(join(cwd, 'src/math.ts'), math);
  await vi.waitFor(async () => expect(await check()).toEqual([]), {
    timeout: 5000,
  });
  expect(start).toHaveBeenCalledOnce();
}, 30_000);

test('starts again after the server ends, and stops when closed', async () => {
  const { cwd, servers, start } = await createProject();
  const outline = () =>
    servers.use('typescript', signal(), async (client) => {
      const path = join(cwd, 'src/math.ts');
      await client.show(path, 'typescript', math);
      return client.fileSymbols(path, signal());
    });
  await expect(outline()).resolves.toHaveLength(1);
  const [first] = start.mock.results;
  const process = first?.type === 'return' ? first.value : undefined;
  process?.stop();
  await process?.ended;
  await expect(outline()).resolves.toHaveLength(1);
  expect(start).toHaveBeenCalledTimes(2);
  servers.close();
  const second = start.mock.results[1];
  await (second?.type === 'return' ? second.value.ended : undefined);
  expect(servers.running()).toEqual([]);
}, 30_000);

test('explains a missing or old TypeScript', async () => {
  const { cwd, servers } = await createProject();
  await rm(join(cwd, 'node_modules/typescript'));
  const use = () =>
    servers.use('typescript', signal(), () => Promise.resolve());
  await expect(use()).rejects.toThrow('This project has none.');
  expect(servers.hasFailed('typescript')).toBe(true);
  await mkdir(join(cwd, 'node_modules/typescript'));
  await writeFile(
    join(cwd, 'node_modules/typescript/package.json'),
    JSON.stringify({ version: '5.9.3' }),
  );
  await expect(use()).rejects.toThrow('This project has 5.9.3.');
});

const toolResults = (messages: Array<unknown>) =>
  messages.flatMap((message) =>
    isRecord(message) && message['role'] === 'tool'
      ? [
          typeof message['content'] === 'string'
            ? message['content']
            : JSON.stringify(message['content']),
        ]
      : [],
  );

const steps = [
  {
    name: 'code',
    input: { action: 'definition', path: 'src/main.ts', symbol: 'double' },
  },
  {
    name: 'code',
    input: { action: 'references', path: 'src/math.ts', symbol: 'double' },
  },
  { name: 'code', input: { action: 'symbols', path: 'src/main.ts' } },
  {
    name: 'edit',
    input: {
      path: 'src/main.ts',
      edits: [{ oldText: 'double(3)', newText: "double('three')" }],
    },
  },
  {
    name: 'edit',
    input: {
      path: 'src/main.ts',
      edits: [{ oldText: 'const four', newText: 'const vier' }],
    },
  },
  {
    name: 'code',
    input: {
      action: 'rename',
      path: 'src/math.ts',
      symbol: 'double',
      line: 1,
      newName: 'twice',
    },
  },
  { name: 'code', input: { action: 'symbols', symbol: 'twice' } },
];

test('answers, reports new errors and renames in a session', async () => {
  let results: Array<string> = [];
  await using agent = await localAgent((messages) => {
    results = toolResults(messages);
    return steps[results.length];
  });
  await writeProject(agent.cwd);
  await agent.run(['--approve', '--mode', 'json']);
  const [definition, references, symbols, bad, unrelated, rename, search] =
    results;
  expect(definition).toBe(
    'src/math.ts:1: export function double(value: number): number {',
  );
  expect(references?.split('\n')).toHaveLength(4);
  expect(references).toContain('src/main.ts:4: export const four');
  expect(symbols).toContain('4: variable four');
  expect(bad).toContain('New errors in this file after the edit:');
  expect(bad).toContain('src/main.ts:5: Argument of type');
  expect(unrelated).not.toContain('New errors');
  expect(rename).toContain('Renamed double to twice in 2 files');
  expect(search).toContain('src/math.ts:1: function twice');
  await expect(readFile(join(agent.cwd, 'src/main.ts'), 'utf8')).resolves.toBe(
    "// double is defined elsewhere\nimport { twice } from './math.ts';\n\nexport const vier: number = twice(2);\nexport const six: number = twice('three');\n",
  );
}, 60_000);

test('starts nothing in a project that is not trusted', async () => {
  let results: Array<string> = [];
  await using agent = await localAgent((messages) => {
    results = toolResults(messages);
    return steps[results.length ? steps.length : 0];
  });
  await writeProject(agent.cwd);
  await agent.run(['--no-approve', '--mode', 'json']);
  expect(results).toEqual(['Code intelligence needs a trusted project.']);
}, 60_000);

const nixd = (process.env['PATH'] ?? '')
  .split(delimiter)
  .map((directory) => join(directory, 'nixd'))
  .find((path) => existsSync(path));

/** Checks a Nix file twice in a row, so late errors for old text would show. */
async function checkNix(servers: LanguageServers) {
  const path = join(servers.root, 'default.nix');
  const errors = (text: string) =>
    servers.use('nix', signal(), async (client) => {
      await client.show(path, 'nix', text);
      return (await client.diagnostics(path, signal())).map(messageText);
    });
  return Promise.all([
    errors('{ a = missing; }'),
    errors('{ a = 1; }'),
    errors('{ a = other; }'),
  ]);
}

const nixErrors = [
  ['undefined variable `missing`'],
  [],
  ['undefined variable `other`'],
];

test.skipIf(!nixd)('reads the errors that nixd sends by itself', async () => {
  const { servers } = await createProject();
  await expect(checkNix(servers)).resolves.toEqual(nixErrors);
});

test.skipIf(!nixd || process.platform !== 'darwin')(
  'runs both servers in the sandbox',
  async () => {
    await using fixture = await workspace();
    await writeProject(fixture.cwd);
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      fixture.agentDir,
    );
    const servers = new LanguageServers(fixture.cwd, (program, args, cwd) =>
      sandbox.server(program, args, cwd),
    );
    await expect(checkNix(servers)).resolves.toEqual(nixErrors);
    const path = join(fixture.cwd, 'src/main.ts');
    await expect(
      servers.use('typescript', signal(), async (client) => {
        await client.show(path, 'typescript', main.replace('double(3)', '3n'));
        return (await client.diagnostics(path, signal())).map(messageText);
      }),
    ).resolves.toEqual([expect.stringContaining("Type 'bigint'")]);
    servers.close();
    await sandbox.dispose();
  },
  30_000,
);
