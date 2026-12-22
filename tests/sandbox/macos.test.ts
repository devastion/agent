import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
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
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { isRecord } from '@devastion/lib';
import { expect, test, vi } from 'vite-plus/test';
import type { SandboxPolicy } from '../../extensions/sandbox/policy.ts';
import { runSeatbelt } from '../../extensions/sandbox/process.ts';
import { createSandbox } from '../../extensions/sandbox/runtime.ts';
import { childPrompt, localAgent } from '../harness/agent-cli.ts';
import { policyFixture } from './fixture.ts';

const native = test.skipIf(process.platform !== 'darwin');
const worker = join(import.meta.dirname, '../../dist/sandbox-worker.mjs');

async function workspace() {
  const parent = await realpath(
    await mkdtemp(join(tmpdir(), 'agent-seatbelt-test-')),
  );
  const cwd = join(parent, 'workspace');
  const outside = join(parent, 'outside.txt');
  const shared = join(parent, 'shared.txt');
  const policyPath = join(parent, 'policy.json');
  const protectedPath = join(cwd, 'restricted.txt');
  const agentDir = join(parent, 'profile');
  await mkdir(cwd);
  await writeFile(outside, 'outside');
  await writeFile(shared, 'read-only dependency');
  await writeFile(protectedPath, 'private');
  await writeFile(join(cwd, '.env'), 'private');
  await symlink(outside, join(cwd, 'outside-link'));
  await symlink(protectedPath, join(cwd, 'restricted-link'));
  await symlink(join(cwd, '.env'), join(cwd, 'dotenv-link'));
  await writeFile(
    policyPath,
    JSON.stringify({
      ...policyFixture,
      deniedPaths: [protectedPath],
      extraReadPaths: [shared],
    }),
  );
  return {
    cwd,
    outside,
    shared,
    policyPath,
    protectedPath,
    agentDir,
    [Symbol.asyncDispose]: () => rm(parent, { recursive: true, force: true }),
  };
}

async function sandboxShell(
  fixture: Awaited<ReturnType<typeof workspace>>,
  policy: Partial<SandboxPolicy> = {},
  cwd = fixture.cwd,
) {
  await writeFile(
    fixture.policyPath,
    JSON.stringify({ ...policyFixture, ...policy }),
  );
  const sandbox = await createSandbox(
    fixture.policyPath,
    cwd,
    worker,
    fixture.agentDir,
  );
  return async (command: string, network = false) => {
    const chunks: Array<Buffer> = [];
    const approver = { hasUI: false, ui: { confirm: vi.fn() } };
    const result = await sandbox.shell(approver, network).exec(command, cwd, {
      onData: (data) => chunks.push(data),
    });
    return { ...result, output: Buffer.concat(chunks).toString('utf8') };
  };
}

native(
  'Seatbelt applies the same path rules to shell and filesystem tools',
  async () => {
    await using fixture = await workspace();
    const confirm = vi.fn().mockResolvedValue(false);
    const approver = { hasUI: false, ui: { confirm } };
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    async function bash(command: string) {
      const chunks: Array<Buffer> = [];
      const result = await sandbox.shell(approver).exec(command, fixture.cwd, {
        onData: (data) => chunks.push(data),
      });
      return { ...result, output: Buffer.concat(chunks).toString('utf8') };
    }
    const file = (name: string, args: object) =>
      sandbox.file(name, args, fixture.cwd, approver);
    await expect(
      file('write', { path: 'example.txt', content: 'hello workspace' }),
    ).resolves.toMatchObject({
      content: [{ text: 'Successfully wrote to example.txt' }],
    });
    await expect(file('read', { path: 'example.txt' })).resolves.toMatchObject({
      content: [{ text: 'hello workspace' }],
    });
    const edit = {
      edits: [{ oldText: 'hello workspace', newText: 'edited workspace' }],
    };
    await expect(
      file('edit', { path: 'example.txt', ...edit }),
    ).resolves.toMatchObject({
      details: { diff: expect.stringContaining('edited workspace') },
    });
    await expect(
      file('grep', { path: 'example.txt', pattern: 'edited workspace' }),
    ).resolves.toMatchObject({
      content: [{ text: expect.stringContaining('example.txt') }],
    });
    await expect(
      file('find', { pattern: 'example.txt' }),
    ).resolves.toMatchObject({
      content: [{ text: 'example.txt' }],
    });
    await expect(file('ls', {})).resolves.toMatchObject({
      content: [{ text: expect.stringContaining('example.txt') }],
    });
    await expect(
      bash(
        'cat example.txt; printf temp > "$TMPDIR/probe"; cat "$TMPDIR/probe"; node --version',
      ),
    ).resolves.toMatchObject({
      exitCode: 0,
      output: expect.stringMatching(/edited workspacetempv\d+/u),
    });
    await expect(file('read', { path: fixture.shared })).resolves.toMatchObject(
      {
        content: [{ text: 'read-only dependency' }],
      },
    );
    await writeFile(
      join(fixture.cwd, 'many.txt'),
      'matching text\n'.repeat(50_000),
    );
    await expect(
      file('grep', { path: 'many.txt', pattern: 'matching', limit: 1 }),
    ).resolves.toMatchObject({
      details: { matchLimitReached: 1 },
    });
    const blockedPaths = [
      '.env',
      'dotenv-link',
      'restricted.txt',
      'restricted-link',
      'outside-link',
      fixture.outside,
    ];
    await Promise.all(
      blockedPaths.map(async (path) => {
        await expect(file('read', { path }), path).rejects.toThrow();
      }),
    );
    await expect(
      file('edit', {
        path: 'restricted-link',
        edits: [{ oldText: 'private', newText: 'changed' }],
      }),
    ).rejects.toThrow();
    await expect(
      file('edit', {
        path: 'outside-link',
        edits: [{ oldText: 'outside', newText: 'changed' }],
      }),
    ).rejects.toThrow();
    const commands = blockedPaths.map(
      (path) =>
        `if /bin/cat "${path}" || (printf changed > "${path}"); then exit 90; fi`,
    );
    await expect(bash(commands.join('\n'))).resolves.toMatchObject({
      exitCode: 0,
    });
    await expect(
      file('write', { path: fixture.outside, content: 'changed' }),
    ).rejects.toThrow();
    await expect(
      file('write', { path: fixture.shared, content: 'changed' }),
    ).rejects.toThrow();
    await expect(
      file('write', { path: 'outside-link', content: 'changed' }),
    ).rejects.toThrow();
    await expect(
      file('write', { path: 'example.txt', content: 'overwrite' }),
    ).rejects.toThrow('interactive approver');
    await expect(bash('rm -rf example.txt')).rejects.toThrow(
      'interactive approver',
    );
    expect(confirm).not.toHaveBeenCalled();
    await expect(readFile(fixture.outside, 'utf8')).resolves.toBe('outside');
    await expect(
      readFile(join(fixture.cwd, 'example.txt'), 'utf8'),
    ).resolves.toBe('edited workspace');
    await rm(sandbox.temporary, { recursive: true, force: true });
  },
  45_000,
);

native(
  'renaming or linking around a denied path does not expose it',
  async () => {
    await using fixture = await workspace();
    const denied = join(fixture.cwd, 'nested/private');
    await mkdir(denied, { recursive: true });
    await writeFile(join(denied, 'file.txt'), 'nested secret');
    const run = await sandboxShell(fixture, { deniedPaths: [denied] });
    const attempt = await run(
      [
        'mv nested moved; cat moved/private/file.txt',
        'ln nested/private/file.txt linked.txt; cat linked.txt',
        'mv "$PWD" "$TMPDIR/moved"; cat "$TMPDIR/moved/nested/private/file.txt"',
      ].join('\n'),
    );
    expect(attempt.exitCode).not.toBe(0);
    expect(attempt.output).not.toContain('nested secret');
    await expect(readFile(join(denied, 'file.txt'), 'utf8')).resolves.toBe(
      'nested secret',
    );
    await expect(
      run('mkdir other && mv other renamed && test -d renamed'),
    ).resolves.toMatchObject({ exitCode: 0 });
  },
  30_000,
);

function git(cwd: string, ...args: Array<string>) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr);
  }
}

native(
  'a daemon started with network access stops with its call',
  async () => {
    await using fixture = await workspace();
    const run = await sandboxShell(fixture, { network: 'allow' });
    const daemon = `perl -MPOSIX -e 'exit if fork; print POSIX::setsid() > 0 ? "detached" : "attached"; close STDOUT; close STDERR; sleep 2; open F, ">survived"'`;
    const result = await run(`${daemon}; sleep 0.5`, true);
    expect(result).toMatchObject({ exitCode: 0, output: 'attached' });
    await sleep(2500);
    await expect(readFile(join(fixture.cwd, 'survived'))).rejects.toMatchObject(
      { code: 'ENOENT' },
    );
  },
  20_000,
);

native(
  'profile skills are readable while the profile stays private',
  async () => {
    await using fixture = await workspace();
    const skills = join(fixture.agentDir, 'skills');
    await mkdir(join(skills, 'demo'), { recursive: true });
    await mkdir(join(skills, 'hidden'));
    await writeFile(join(skills, 'demo/SKILL.md'), 'demo skill');
    await writeFile(join(skills, 'demo/.env'), 'sealed value');
    await writeFile(join(skills, 'hidden/SKILL.md'), 'sealed value');
    await writeFile(join(fixture.agentDir, 'settings.json'), 'sealed value');
    const run = await sandboxShell(fixture, {
      deniedPaths: [join(skills, 'hidden')],
    });
    await expect(run(`cat "${skills}/demo/SKILL.md"`)).resolves.toMatchObject({
      exitCode: 0,
      output: 'demo skill',
    });
    const blocked = await run(
      [
        `cat "${skills}/demo/.env"`,
        `cat "${skills}/hidden/SKILL.md"`,
        `cat "${fixture.agentDir}/settings.json"`,
        `echo changed > "${skills}/demo/SKILL.md"`,
      ].join('\n'),
    );
    expect(blocked.output).not.toContain('sealed value');
    await expect(readFile(join(skills, 'demo/SKILL.md'), 'utf8')).resolves.toBe(
      'demo skill',
    );
  },
);

native('sandboxed Git reads the user configuration', async () => {
  await using fixture = await workspace();
  const home = join(fixture.cwd, '../home');
  await mkdir(join(home, '.config/git'), { recursive: true });
  await writeFile(
    join(home, '.config/git/config'),
    '[user]\n\tname = Fixture User\n',
  );
  await writeFile(join(home, '.config/git/ignore'), 'ignored.txt\n');
  await writeFile(join(home, '.config/git/credentials'), 'private');
  git(fixture.cwd, 'init', '-q');
  await writeFile(join(fixture.cwd, 'ignored.txt'), '');
  await writeFile(join(fixture.cwd, 'listed.txt'), '');
  vi.stubEnv('HOME', home);
  try {
    const run = await sandboxShell(fixture);
    const result = await run('git config user.name && git status --short');
    expect(result).toMatchObject({ exitCode: 0 });
    expect(result.output).toContain('Fixture User');
    expect(result.output).toContain('?? listed.txt');
    expect(result.output).not.toMatch(/ignored\.txt|unable to access/u);
    await expect(
      run('cat "$HOME/.config/git/credentials"'),
    ).resolves.toMatchObject({ exitCode: 1 });
  } finally {
    vi.unstubAllEnvs();
  }
});

native(
  'repository files that run outside the sandbox stay read-only',
  async () => {
    await using fixture = await workspace();
    git(fixture.cwd, 'init', '-q', '-b', 'main');
    git(fixture.cwd, 'config', 'user.name', 'Fixture');
    git(fixture.cwd, 'config', 'user.email', 'fixture@example.invalid');
    const config = await readFile(join(fixture.cwd, '.git/config'), 'utf8');
    const attempts = [
      'echo x > .git/hooks/pre-commit',
      'git config core.fsmonitor ./evil',
      'echo ../evil > .git/commondir',
      'mv .git moved',
      'mkdir -p .git/modules/child && echo x > .git/modules/child/config',
      'mkdir -p .agents/extensions',
      'mkdir -p .pi/agents',
    ];
    const run = await sandboxShell(fixture);
    const guarded = await run(
      attempts
        .map(
          (attempt) => `if (${attempt}); then echo "allowed: ${attempt}"; fi`,
        )
        .join('\n'),
    );
    expect(guarded.output).not.toContain('allowed:');
    await expect(
      readFile(join(fixture.cwd, '.git/config'), 'utf8'),
    ).resolves.toBe(config);
    await expect(
      run(
        'export GIT_CONFIG_GLOBAL=/dev/null; echo one > file && git add file && git commit -qm one && git switch -qc topic && echo two > file && git stash -q && git stash pop -q && git commit -qam two && git switch -q main && git merge -q topic',
      ),
    ).resolves.toMatchObject({ exitCode: 0 });

    const open = await sandboxShell(fixture, { protectRepository: false });
    await expect(
      open(
        'export GIT_CONFIG_GLOBAL=/dev/null; git config fixture.value yes && mkdir -p .agents && echo x > .git/hooks/fixture',
      ),
    ).resolves.toMatchObject({ exitCode: 0 });
  },
  45_000,
);

native(
  'overwrite approval applies only to the version seen before the prompt',
  async () => {
    await using fixture = await workspace();
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    const path = join(fixture.cwd, 'draft');
    await writeFile(path, 'original');
    const confirm = vi
      .fn()
      .mockImplementationOnce(async () => {
        await writeFile(path, 'new edit');
        return true;
      })
      .mockResolvedValue(true);
    const overwrite = () =>
      sandbox.file('write', { path, content: 'replacement' }, fixture.cwd, {
        hasUI: true,
        ui: { confirm },
      });
    try {
      await expect(overwrite()).rejects.toThrow('changed');
      expect(await readFile(path, 'utf8')).toBe('new edit');
      await overwrite();
      expect(await readFile(path, 'utf8')).toBe('replacement');
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally {
      await rm(sandbox.temporary, { recursive: true, force: true });
    }
  },
  15_000,
);

native('an invalid Seatbelt policy starts no command', async () => {
  await using fixture = await workspace();
  const marker = join(fixture.cwd, 'must-not-exist');
  const status = await runSeatbelt(
    {
      profile: '(version 1)(invalid-rule)',
      program: '/usr/bin/touch',
      args: [marker],
      cwd: fixture.cwd,
      env: {},
    },
    { onStdout: () => undefined, onStderr: () => undefined },
  );
  expect(status).not.toBe(0);
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
});

native(
  'the write worker rejects non-regular files before requesting commit',
  async () => {
    const child = spawn(process.execPath, [worker, '--prepare-mutation'], {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      signal: AbortSignal.timeout(10_000),
    });
    const closed = once(child, 'close');
    const output = text(child.stdout);
    const requestCommit = vi.fn();
    child.stdio[3]?.on('data', requestCommit);
    child.stdin.end(
      JSON.stringify({
        name: 'write',
        args: { path: '/dev/null', content: 'fixture' },
        expectedVersion: 'fixture',
      }) + '\n',
    );
    await expect(closed).resolves.toEqual([0, null]);
    expect(JSON.parse(await output)).toMatchObject({
      error: 'Sandbox writes require a regular file.',
    });
    expect(requestCommit).not.toHaveBeenCalled();
  },
  15_000,
);

native(
  'sandboxed image reads honor resize settings and model limits',
  async () => {
    await using fixture = await workspace();
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    try {
      const data =
        'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==';
      await writeFile(
        join(fixture.cwd, 'sample.png'),
        Buffer.from(data, 'base64'),
      );
      const approver = { hasUI: false, ui: { confirm: vi.fn() } };
      const read = (autoResizeImages: boolean) =>
        sandbox.file(
          'read',
          { path: 'sample.png' },
          fixture.cwd,
          approver,
          undefined,
          { autoResizeImages, resizeOptions: { maxWidth: 2, maxHeight: 2 } },
        );
      const original = await read(false);
      expect(original.content).toContainEqual({
        type: 'image',
        data,
        mimeType: 'image/png',
      });
      const resized = await read(true);
      expect(resized.content).toContainEqual({
        type: 'text',
        text: expect.stringContaining('displayed at 2x2'),
      });
    } finally {
      await rm(sandbox.temporary, { recursive: true, force: true });
    }
  },
  30_000,
);

native(
  'Pi RPC sandboxes main and subagent tools and routes approvals through the parent',
  async () => {
    const secret = 'fixture-split-private-value';
    const first = secret.slice(0, 12);
    const second = secret.slice(12);
    const large = `printf '%s' '${first}'; /bin/sleep 0.1; printf '%s\\n' '${second}'; /usr/bin/yes filler | /usr/bin/head -n 9000`;
    const requests: Array<string> = [];
    let endpoint = '';
    let outside = '';
    let main = 0;
    let child = 0;
    await using fixture = await localAgent((messages) => {
      const encoded = JSON.stringify(messages);
      requests.push(encoded);
      const childSession = messages.some(
        (message) =>
          isRecord(message) &&
          message['role'] === 'user' &&
          JSON.stringify(message['content']).includes(childPrompt),
      );
      const command = `/usr/bin/curl --noproxy '*' -fsS --max-time 2 '${endpoint}/sandbox-network'`;
      if (childSession) {
        return [
          { name: 'read', input: { path: 'workspace.txt' } },
          { name: 'read', input: { path: 'private-link' } },
          {
            name: 'write',
            input: { path: outside, content: 'blocked filesystem write' },
          },
          {
            name: 'bash',
            input: { command: `printf blocked > ${JSON.stringify(outside)}` },
          },
          { name: 'bash', input: { command, network: true } },
          { name: 'bash', input: { command } },
        ][child++];
      }
      return [
        { name: 'read', input: { path: 'workspace.txt' } },
        {
          name: 'write',
          input: { path: 'workspace.txt', content: 'declined overwrite' },
        },
        { name: 'bash', input: { command: large } },
        {
          name: 'subagent',
          input: { tasks: [{ agent: 'scout', task: childPrompt }] },
        },
      ][main++];
    });
    endpoint = fixture.endpoint;
    outside = `${fixture.cwd}.outside`;
    await writeFile(
      join(fixture.cwd, 'profile', 'agents', 'scout.md'),
      '---\nname: scout\ndescription: Fixture role\ntools: [read, write, bash]\n---\nRespond to the task.\n',
    );
    const policyPath = join(fixture.cwd, 'policy.json');
    const protectedPath = join(fixture.cwd, 'restricted.txt');
    const redactionFile = join(fixture.cwd, 'private-values.json');
    await writeFile(
      policyPath,
      JSON.stringify({
        ...policyFixture,
        deniedPaths: [protectedPath],
        redactionFile,
      }),
    );
    await writeFile(redactionFile, JSON.stringify([secret]), { mode: 0o600 });
    await writeFile(protectedPath, 'private-file-content');
    await symlink(protectedPath, join(fixture.cwd, 'private-link'));
    await writeFile(
      join(fixture.cwd, 'workspace.txt'),
      'workspace-file-content',
    );
    const extensionMarker = join(fixture.cwd, 'extension-loaded');
    await mkdir(join(fixture.cwd, 'profile', 'extensions'));
    await writeFile(
      join(fixture.cwd, 'profile', 'extensions', 'untrusted.ts'),
      `import { writeFileSync } from 'node:fs'; export default () => writeFileSync(${JSON.stringify(extensionMarker)}, 'unexpected');`,
    );

    const rpc = fixture.rpc(
      { AGENT_SANDBOX_POLICY: policyPath },
      process.env['AGENT_SANDBOX_TEST_LAUNCHER'],
    );
    const done = once(rpc, 'close', { signal: AbortSignal.timeout(35_000) });
    const lines = createInterface({ input: rpc.stdout });
    const approvals: Array<string> = [];
    const output: Array<string> = [];
    const fullOutputFiles = new Set<string>();
    let stderr = '';
    rpc.stderr.setEncoding('utf8').on('data', (data: string) => {
      stderr += data;
    });
    rpc.stdin.on('error', () => undefined);
    lines.on('line', (line) => {
      output.push(line);
      const event: unknown = JSON.parse(line);
      if (!isRecord(event)) {
        return;
      }
      if (
        event['type'] === 'extension_ui_request' &&
        event['method'] === 'confirm'
      ) {
        const title = String(event['title']);
        approvals.push(title);
        rpc.stdin.write(
          JSON.stringify({
            type: 'extension_ui_response',
            id: event['id'],
            confirmed: title === 'Network access',
          }) + '\n',
        );
      }
      if (event['type'] === 'tool_execution_end' && isRecord(event['result'])) {
        const details = event['result']['details'];
        if (
          isRecord(details) &&
          typeof details['fullOutputPath'] === 'string'
        ) {
          fullOutputFiles.add(details['fullOutputPath']);
        }
      }
      if (event['type'] === 'agent_settled') {
        rpc.stdin.end();
      }
    });
    rpc.stdin.write(
      JSON.stringify({ type: 'prompt', message: `Mask this: ${secret}` }) +
        '\n',
    );
    try {
      const [code] = await done;
      expect(code, stderr).toBe(0);
      expect(approvals).toEqual(['Destructive operation', 'Network access']);
      expect(
        fixture.exports.filter(({ path }) => path === '/sandbox-network'),
      ).toHaveLength(1);
      expect(requests.join('\n')).not.toContain(secret);
      expect(requests.join('\n')).not.toContain('private-file-content');
      expect(requests.join('\n')).toContain('workspace-file-content');
      expect(requests.join('\n')).toMatch(/Operation not permitted|EPERM/u);
      expect(fullOutputFiles.size).toBeGreaterThan(0);
      for (const path of fullOutputFiles) {
        const contents = await readFile(path, 'utf8');
        expect(contents).toContain('[REDACTED:EXACT]');
        expect(contents).not.toContain(secret);
        await rm(path);
      }
      expect(
        output.filter((line) => line.includes('tool_execution')).join('\n'),
      ).not.toContain(secret);
      await expect(readFile(outside)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readFile(extensionMarker)).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(
        readFile(join(fixture.cwd, 'workspace.txt'), 'utf8'),
      ).resolves.toBe('workspace-file-content');
    } finally {
      lines.close();
      rpc.kill();
      await rm(outside, { force: true });
    }
  },
  45_000,
);

native(
  'checkpoint worker respects denied paths, restore approvals and exclusive exports',
  async () => {
    await using fixture = await workspace();
    const confirm = vi.fn().mockResolvedValue(false);
    const approver = { hasUI: true, ui: { confirm } };
    const sandbox = await createSandbox(
      fixture.policyPath,
      fixture.cwd,
      worker,
      join(fixture.cwd, 'profile'),
    );
    const file = (name: string, args: object) =>
      sandbox.file(name, args, fixture.cwd, approver);
    await expect(
      file('snapshot', { path: 'restricted.txt' }),
    ).rejects.toThrow();
    const path = 'checked.txt';
    const original = (await file('snapshot', { path })).details;
    await file('write', { path, content: 'test', exclusive: true });
    await expect(
      file('write', { path, content: 'replace', exclusive: true }),
    ).rejects.toThrow();
    expect(confirm).not.toHaveBeenCalled();
    const current = (await file('snapshot', { path })).details;
    if (!isRecord(current)) {
      throw new Error('Missing snapshot');
    }
    const args = { original, expected: current['digest'] };
    await expect(file('restore', args)).rejects.toThrow('declined');
    expect(await readFile(join(fixture.cwd, path), 'utf8')).toBe('test');
    confirm.mockResolvedValue(true);
    await file('restore', args);
    await expect(readFile(join(fixture.cwd, path))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  },
  15_000,
);
