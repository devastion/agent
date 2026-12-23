import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, vi } from 'vite-plus/test';
import { runSeatbelt } from '../../extensions/sandbox/process.ts';
import { native, sandboxShell, workspace } from './macos-fixture.ts';

function git(cwd: string, ...args: Array<string>) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr);
  }
}

native(
  'renaming or linking around a denied path does not expose it',
  { concurrent: true, timeout: 60_000 },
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
);

native(
  'a daemon started with network access stops with its call',
  { concurrent: true, timeout: 60_000 },
  async () => {
    await using fixture = await workspace();
    const run = await sandboxShell(fixture, { network: 'allow' });
    const pidFile = join(fixture.cwd, 'daemon.pid');
    // The PID file appears only after the daemon has printed its line.
    const daemon = `perl -MPOSIX -e 'exit if fork; print POSIX::setsid() > 0 ? "detached" : "attached"; close STDOUT; close STDERR; open F, ">daemon.tmp"; print F $$; close F; rename "daemon.tmp", "daemon.pid"; sleep 60'`;
    const result = await run(
      `${daemon}; until [ -s daemon.pid ]; do sleep 0.05; done`,
      true,
    );
    expect(result).toMatchObject({ exitCode: 0, output: 'attached' });
    const pid = Number(await readFile(pidFile, 'utf8'));
    expect(pid).toBeGreaterThan(1);
    await vi.waitFor(
      () => expect(() => process.kill(pid, 0)).toThrow('ESRCH'),
      { timeout: 60_000 },
    );
  },
);

native(
  'profile skills are readable while the profile stays private',
  { concurrent: true, timeout: 60_000 },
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

// Stubs HOME for the whole process, so it cannot overlap the other tests.
native(
  'sandboxed Git reads the user configuration',
  { timeout: 60_000 },
  async () => {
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
  },
);

native(
  'repository files that run outside the sandbox stay read-only',
  { concurrent: true, timeout: 60_000 },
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
);

native(
  'an invalid Seatbelt policy starts no command',
  { concurrent: true, timeout: 60_000 },
  async () => {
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
  },
);
