import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { exactRedactor } from '../../extensions/sandbox/redactor.ts';
import { expect, test, vi } from 'vite-plus/test';
import {
  isDestructive,
  requireApproval,
} from '../../extensions/sandbox/approvals.ts';
import {
  parsePolicy,
  seatbeltProfile,
  toolCredentials,
} from '../../extensions/sandbox/policy.ts';
import { sandboxArguments } from '../../extensions/sandbox/runtime.ts';

import { policyFixture } from './fixture.ts';

test('policy validates decisions, absolute paths and environment names', () => {
  expect(parsePolicy(policyFixture)).toEqual(policyFixture);
  expect(() => parsePolicy({ ...policyFixture, network: true })).toThrow(
    'network',
  );
  expect(() =>
    parsePolicy({ ...policyFixture, deniedPaths: ['relative'] }),
  ).toThrow('deniedPaths');
  expect(() =>
    parsePolicy({ ...policyFixture, redactionFile: '/path\nextra' }),
  ).toThrow('redactionFile');
  expect(() =>
    parsePolicy({
      ...policyFixture,
      allowedEnvironmentVariables: ['name=value'],
    }),
  ).toThrow('allowedEnvironmentVariables');
  const { protectRepository: _, ...older } = policyFixture;
  expect(parsePolicy(older).protectRepository).toBe(true);
  expect(() =>
    parsePolicy({ ...policyFixture, protectRepository: 'no' }),
  ).toThrow('protectRepository');
});

test('profile quotes paths, denies physical secret paths, and grants IP only on request', () => {
  const parent = realpathSync(
    mkdtempSync(join(tmpdir(), 'agent-policy-test-')),
  );
  try {
    const secret = join(parent, 'secret"file');
    const alias = join(parent, 'alias');
    writeFileSync(secret, 'fixture');
    symlinkSync(secret, alias);
    const policy = parsePolicy({ ...policyFixture, deniedPaths: [alias] });
    const paths = {
      workspace: parent,
      temporary: join(parent, 'tmp'),
      runtimePaths: [],
      privatePaths: [],
      skillPaths: [],
      userFiles: [],
      hookPaths: [],
    };
    const deny = seatbeltProfile(policy, { ...paths, network: false });
    const allow = seatbeltProfile(policy, { ...paths, network: true });
    expect(deny).toContain('(deny default)');
    expect(deny).toContain(
      `(allow file-write* (subpath "${parent}") (subpath "${parent}/tmp"))`,
    );
    expect(deny.split('\n').at(-2)).toContain(JSON.stringify(secret));
    expect(deny.split('\n').at(-1)).toBe(
      `(deny file-write-unlink (path-ancestors ${JSON.stringify(alias)}) (path-ancestors ${JSON.stringify(secret)}))`,
    );
    expect(deny).not.toContain('allow network-outbound');
    expect(allow).toContain('(allow network-outbound (remote ip))');
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('tool environment excludes credentials and duplicate secret values', () => {
  const policy = parsePolicy({
    ...policyFixture,
    allowedEnvironmentVariables: [
      'GH_TOKEN',
      'CUSTOM_VARIABLE',
      'DUPLICATE',
      'PROJECT_MODE',
    ],
    redactEnvironmentVariables: ['CUSTOM_VARIABLE'],
  });
  const result = toolCredentials(
    policy,
    {
      PATH: '/bin',
      GH_TOKEN: 'fixture-token',
      CUSTOM_VARIABLE: 'custom-secret',
      DUPLICATE: 'contains-custom-secret',
      PROJECT_MODE: 'test',
      UNLISTED: 'ignored',
    },
    '/private/tmp/sandbox',
  );
  expect(result.credentials).toEqual(['fixture-token', 'custom-secret']);
  expect(result.env).toEqual({
    HOME: homedir(),
    PATH: '/bin',
    PROJECT_MODE: 'test',
    PI_OFFLINE: '1',
    TMPDIR: '/private/tmp/sandbox',
    TMP: '/private/tmp/sandbox',
    TEMP: '/private/tmp/sandbox',
  });
});

test('ordinary and short values do not become secrets', () => {
  const source = {
    PATH: '/profiles/default/bin:/opt/listed/bin',
    AWS_PROFILE: 'default',
    AWS_REGION: 'eu-central-1',
    AWS_SDK_LOAD_CONFIG: '1',
    SHORT_TOKEN: 'json',
    LONG_TOKEN: 'fixture-token',
    CUSTOM: 'listed',
  };
  const allowedEnvironmentVariables = [
    'AWS_PROFILE',
    'AWS_SDK_LOAD_CONFIG',
    'SHORT_TOKEN',
  ];
  const result = toolCredentials(
    parsePolicy({
      ...policyFixture,
      allowedEnvironmentVariables,
      redactEnvironmentVariables: ['CUSTOM'],
    }),
    source,
    '/private/tmp/sandbox',
  );
  expect(result.credentials).toEqual(['fixture-token', 'listed']);
  expect(result.env).toMatchObject({
    PATH: source.PATH,
    AWS_PROFILE: 'default',
  });
  expect(result.env).not.toHaveProperty('SHORT_TOKEN');
  expect(result.env).not.toHaveProperty('AWS_SDK_LOAD_CONFIG');

  const explicit = toolCredentials(
    parsePolicy({
      ...policyFixture,
      redactEnvironmentVariables: ['AWS_PROFILE', 'SHORT_TOKEN'],
    }),
    source,
    '/private/tmp/sandbox',
  );
  expect(explicit.credentials).toEqual(['default', 'json', 'fixture-token']);
});

test('sandbox flags take effect before the positional argument separator', () => {
  expect(
    sandboxArguments(
      ['--agent-dir', 'profile', '--', '-e'],
      '/work',
      '/default',
    ),
  ).toEqual({
    agentDir: '/work/profile',
    args: ['--no-extensions', '--no-mcp', '--agent-dir', 'profile', '--', '-e'],
  });
  expect(() =>
    sandboxArguments(['-e', 'extension.ts'], '/work', '/default'),
  ).toThrow('External extensions');
  expect(() =>
    sandboxArguments(['--agent-dir', 'profile', 'mcp'], '/work', '/default'),
  ).toThrow('mcp');
});

test.each([
  'rm -rf folder',
  '/bin/rm -f -R -- folder',
  'command rm --recursive folder',
  'git -C repo clean -ffd',
  'git reset --hard HEAD',
  '(rm -rf folder)',
  'echo $(rm -rf folder)',
  'echo `rm -rf folder`',
  String.raw`\rm -rf folder`,
  '"rm" -rf folder',
  'bash -c "rm -rf folder"',
  'rm \\\n  -rf folder',
  'find . -name "*.log" | xargs rm -r',
  'find . -name "*.log" -delete',
  'find . -type d -exec rm -rf {} +',
  'git checkout -- .',
  'git checkout main -- file',
  'git checkout .',
  'git switch --discard-changes main',
  'git restore .',
  'git restore --staged --worktree file',
  'git push --force',
  'git push -f origin main',
  'git push --force-with-lease=main',
  'git push origin +main',
  'git push origin :topic',
  'git branch -D topic',
  'git branch --delete --force topic',
  'git -c user.name=x stash drop',
  'git stash clear',
])('recognizes destructive commands in %s', (command) => {
  expect(isDestructive(command)).toBe(true);
});

test.each([
  'rm file',
  'git clean -n',
  'git reset --soft HEAD',
  'grep -r pattern .',
  'find . -name "*.log"',
  'git checkout -b topic',
  'git switch topic',
  'git restore --staged file',
  'git push -u origin topic',
  'git branch -d topic',
  'git stash',
  'git commit -m "Explain rm -rf and git restore"',
  'npm run build > output.log',
])('leaves ordinary commands alone in %s', (command) =>
  expect(isDestructive(command)).toBe(false),
);

test('approval requires an interactive decision when policy asks', async () => {
  const confirm = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const title = 'Network access';
  const details = 'example';
  const ui = { confirm };
  await expect(
    requireApproval('ask', { hasUI: false, ui }, title, details),
  ).rejects.toThrow('interactive approver');
  await expect(
    requireApproval('deny', { hasUI: true, ui }, title, details),
  ).rejects.toThrow('denied');
  await expect(
    requireApproval('allow', { hasUI: false, ui }, title, details),
  ).resolves.toBe('policy');
  await expect(
    requireApproval('ask', { hasUI: true, ui }, title, details),
  ).rejects.toThrow('declined');
  await expect(
    requireApproval('ask', { hasUI: true, ui }, title, details),
  ).resolves.toBe('user');
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('approval presents complete command text or rejects an oversized preview', async () => {
  const confirm = vi.fn().mockResolvedValue(true);
  const approver = { hasUI: true, ui: { confirm } };
  const command = 'a'.repeat(2044) + '\nend';
  await expect(
    requireApproval('ask', approver, 'Network access', command),
  ).resolves.toBe('user');
  expect(confirm).toHaveBeenCalledWith('Network access', command, {});
  await expect(
    requireApproval('ask', approver, 'Network access', command + ' tail'),
  ).rejects.toThrow('2,048 characters');
  expect(confirm).toHaveBeenCalledOnce();
});

test('exact redaction masks nested field names without overwriting existing fields', () => {
  const marker = 'fixture-marker';
  const redactor = exactRedactor([marker]);
  const source = { nested: { [marker]: marker } };
  const masked = redactor.data(source);
  expect(JSON.stringify(masked)).not.toContain(marker);
  expect(Object.values(masked.nested)).toContain(redactor.mask(marker));
  expect(source.nested[marker]).toBe(marker);
  expect(() =>
    redactor.data({
      nested: { [marker]: 'secret', [redactor.mask(marker)]: 'existing' },
    }),
  ).toThrow(/collision/iu);
});

test('exact redaction preserves structure and holds split secrets before emitting', () => {
  const redactor = exactRedactor(['é🌱 secret', 'secret-long', 'secret']);
  const chunks: Array<string> = [];
  const stream = redactor.stream((chunk) => chunks.push(chunk));
  for (const piece of [
    'before é',
    '🌱 se',
    'cret and sec',
    'ret-lo',
    'ng after',
  ]) {
    stream.push(piece);
  }
  stream.finish();
  expect(chunks.join('')).toBe(
    'before [REDACTED:EXACT] and [REDACTED:EXACT] after',
  );
  expect(
    redactor.data({ content: [{ text: 'a secret' }], details: { count: 2 } }),
  ).toEqual({
    content: [{ text: 'a [REDACTED:EXACT]' }],
    details: { count: 2 },
  });
});
