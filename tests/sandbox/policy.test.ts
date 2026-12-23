import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import {
  parsePolicy,
  seatbeltProfile,
  toolCredentials,
} from '../../extensions/sandbox/policy.ts';

import { policyFixture } from './fixture.ts';

test('policy validates decisions, absolute paths and environment names', () => {
  expect(parsePolicy(policyFixture)).toEqual(policyFixture);
  for (const switchableDefault of ['on', 'off']) {
    const policy = { ...policyFixture, switchableDefault };
    expect(parsePolicy(policy)).toEqual(policy);
  }
  expect(() =>
    parsePolicy({ ...policyFixture, switchableDefault: true }),
  ).toThrow('switchableDefault');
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
