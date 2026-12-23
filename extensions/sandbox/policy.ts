import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute } from 'node:path';
import { isRecord } from '@devastion/lib/diagnostics';

type Decision = 'ask' | 'deny' | 'allow';

export interface SandboxPolicy {
  network: Decision;
  destructiveCommands: Decision;
  extraReadPaths: Array<string>;
  deniedPaths: Array<string>;
  allowedEnvironmentVariables: Array<string>;
  redactEnvironmentVariables: Array<string>;
  redactionFile: string | null;
  protectRepository: boolean;
  switchableDefault?: 'on' | 'off';
}

function strings(
  value: unknown,
  name: string,
  valid: (item: string) => boolean,
) {
  if (!Array.isArray(value)) {
    throw new Error(`Invalid sandbox policy field "${name}".`);
  }
  return value.map((item: unknown) => {
    if (typeof item !== 'string' || !valid(item)) {
      throw new Error(`Invalid sandbox policy field "${name}".`);
    }
    return item;
  });
}

function decision(value: unknown, name: string): Decision {
  if (value === 'ask' || value === 'deny' || value === 'allow') {
    return value;
  }
  throw new Error(`Invalid sandbox policy field "${name}".`);
}

export function absolutePath(value: string) {
  // oxlint-disable-next-line eslint/no-control-regex -- Seatbelt paths cannot contain control characters.
  return isAbsolute(value) && !/[\u0000-\u001f]/u.test(value);
}

const environmentName = (name: string) => /^[a-z_][a-z0-9_]*$/iu.test(name);

export function parsePolicy(input: unknown): SandboxPolicy {
  if (!isRecord(input)) {
    throw new Error('The sandbox policy must be a JSON object.');
  }
  const redactionFile = input['redactionFile'];
  if (
    redactionFile !== null &&
    (typeof redactionFile !== 'string' || !absolutePath(redactionFile))
  ) {
    throw new Error('Invalid sandbox policy field "redactionFile".');
  }
  const protectRepository = input['protectRepository'] ?? true;
  if (typeof protectRepository !== 'boolean') {
    throw new Error('Invalid sandbox policy field "protectRepository".');
  }
  const switchableDefault = input['switchableDefault'];
  if (
    switchableDefault !== undefined &&
    switchableDefault !== 'on' &&
    switchableDefault !== 'off'
  ) {
    throw new Error('Invalid sandbox policy field "switchableDefault".');
  }
  return {
    network: decision(input['network'], 'network'),
    destructiveCommands: decision(
      input['destructiveCommands'],
      'destructiveCommands',
    ),
    extraReadPaths: strings(
      input['extraReadPaths'],
      'extraReadPaths',
      absolutePath,
    ),
    deniedPaths: strings(input['deniedPaths'], 'deniedPaths', absolutePath),
    allowedEnvironmentVariables: strings(
      input['allowedEnvironmentVariables'],
      'allowedEnvironmentVariables',
      environmentName,
    ),
    redactEnvironmentVariables: strings(
      input['redactEnvironmentVariables'],
      'redactEnvironmentVariables',
      environmentName,
    ),
    redactionFile,
    protectRepository,
    ...(switchableDefault === undefined ? null : { switchableDefault }),
  };
}

function readJson<T>(
  path: string,
  description: string,
  parse: (value: unknown) => T,
): T {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`Could not read ${description} as JSON.`);
  }
  return parse(input);
}

export function loadPolicy(path: string) {
  if (!absolutePath(path)) {
    throw new Error('AGENT_SANDBOX_POLICY must be an absolute path.');
  }
  return readJson(path, 'the sandbox policy', parsePolicy);
}

const sensitiveName =
  /(?:^|_)(?:api_?key|key|secret|secrets|token|password|passwd|passphrase|credential|credentials|authentication|authorization|cookie|headers)(?:_|$)|^ssh_|^aws_|^azure_|^gcloud_|^google_application_credentials$|^netrc$|_pat$/iu;

const ordinaryNames = new Set([
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_REGION',
  'AWS_DEFAULT_REGION',
  'SSH_TTY',
]);

const minimumDetectedLength = 8;

const defaultEnvironment = [
  'HOME',
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'LC_COLLATE',
  'LC_MESSAGES',
  'TERM',
  'COLORTERM',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NIX_SSL_CERT_FILE',
];

export function toolCredentials(
  policy: SandboxPolicy,
  source: NodeJS.ProcessEnv,
  temporary: string,
) {
  const hidden = new Set(
    policy.redactEnvironmentVariables.map((name) => name.toUpperCase()),
  );
  const listed = (name: string) => hidden.has(name.toUpperCase());
  const excluded = (name: string) =>
    listed(name) ||
    (sensitiveName.test(name) && !ordinaryNames.has(name.toUpperCase()));
  const credentials = Object.entries(source).flatMap(([name, value]) =>
    value &&
    excluded(name) &&
    (listed(name) || value.length >= minimumDetectedLength)
      ? [value]
      : [],
  );
  if (policy.redactionFile !== null) {
    credentials.push(
      ...readJson(policy.redactionFile, 'the sandbox redaction file', (value) =>
        strings(value, 'redactionFile', (secret) => secret.length > 0),
      ),
    );
  }
  const env = Object.fromEntries(
    [...defaultEnvironment, ...policy.allowedEnvironmentVariables].flatMap(
      (name) => {
        const value = name === 'HOME' ? homedir() : source[name];
        return value !== undefined &&
          !excluded(name) &&
          (name === 'PATH' ||
            !credentials.some((secret) => value.includes(secret)))
          ? [[name, value]]
          : [];
      },
    ),
  );
  return {
    credentials,
    env: {
      ...env,
      TMPDIR: temporary,
      TMP: temporary,
      TEMP: temporary,
      PI_OFFLINE: '1',
    },
  };
}
