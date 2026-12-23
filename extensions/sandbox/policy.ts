import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { credentialPaths, isRecord, hasErrorCode } from '@devastion/lib';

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

function absolutePath(value: string) {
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

/** Variables that match a sensitive pattern but hold ordinary settings. */
const ordinaryNames = new Set([
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_REGION',
  'AWS_DEFAULT_REGION',
  'SSH_TTY',
]);

/** Shorter values, such as "1" or "json", would mask unrelated text. */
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
          // Without PATH every command fails. Output still masks the secret.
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

const systemDirectories = [
  '/bin',
  '/sbin',
  '/usr/bin',
  '/usr/sbin',
  '/usr/lib',
  '/usr/libexec',
  '/usr/share',
  '/System/Library',
  '/System/iOSSupport',
  '/Library/Apple/System/Library',
  '/Library/Developer/CommandLineTools',
  '/Applications/Xcode.app/Contents/Developer',
  '/private/etc/ssl',
  '/private/var/db/timezone',
  '/nix/store',
  // Links into the store for tools that a Nix user profile installs.
  '/private/etc/profiles/per-user',
  '/opt/homebrew/bin',
  '/opt/homebrew/lib',
  '/opt/homebrew/opt',
  '/opt/homebrew/Cellar',
  '/usr/local/bin',
  '/usr/local/lib',
  '/usr/local/opt',
  '/usr/local/Cellar',
];

const systemFiles = [
  '/dev/null',
  '/dev/zero',
  '/dev/random',
  '/dev/urandom',
  '/private/etc/hosts',
  '/private/etc/resolv.conf',
  '/private/etc/localtime',
  '/private/etc/passwd',
  '/private/etc/group',
  '/private/etc/services',
  '/private/etc/protocols',
];

function physicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT') && !hasErrorCode(error, 'ENOTDIR')) {
      throw error;
    }
    const parent = dirname(path);
    return resolve(
      physicalPath(parent),
      path.slice(parent.length + (parent === '/' ? 0 : 1)),
    );
  }
}

function pathVariants(paths: ReadonlyArray<string>) {
  return [
    ...new Set(
      paths.flatMap((path) => {
        const lexical = resolve(path);
        return [lexical, physicalPath(lexical)];
      }),
    ),
  ];
}

function filters(kind: string, paths: ReadonlyArray<string>) {
  return paths
    .map((path) => {
      if (!absolutePath(path)) {
        throw new Error('Invalid path in Seatbelt policy.');
      }
      return `(${kind} ${JSON.stringify(path)})`;
    })
    .join(' ');
}

function denyAccess(paths: ReadonlyArray<string>): ReadonlyArray<string> {
  return paths.length === 0
    ? []
    : [
        `(deny file-read* file-test-existence file-map-executable file-write* ${filters('subpath', paths)})`,
        // Rules match paths, so renaming a parent would expose the denied path under a new name.
        `(deny file-write-unlink ${filters('path-ancestors', paths)})`,
      ];
}

/** Files in a workspace that programs outside the sandbox load or run. */
function repositoryRules(
  workspace: string,
  hookPaths: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const git = join(workspace, '.git');
  const gitFiles = pathVariants([
    git,
    join(git, 'config'),
    join(git, 'config.worktree'),
    join(git, 'commondir'),
  ]);
  const directories = pathVariants([
    join(git, 'hooks'),
    join(workspace, '.agents'),
    join(workspace, '.pi'),
    ...hookPaths,
  ]);
  // Submodules and linked worktrees keep their own copies of these files.
  const nested = filters(
    'subpath',
    pathVariants([join(git, 'modules'), join(git, 'worktrees')]),
  );
  return [
    `(deny file-write* ${filters('literal', gitFiles)} ${filters('subpath', directories)})`,
    `(deny file-write* (require-all (require-any ${nested}) (regex #"/(hooks|config|config\\.worktree|commondir)(/|$)")))`,
    // Renaming a Git directory away and back would replace these files. Git still removes its own working directories.
    `(deny file-write-unlink (require-all (require-any ${nested}) (vnode-type DIRECTORY) (require-not (regex #"/(objects|refs|logs|rebase-merge|rebase-apply|sequencer)(/|$)"))))`,
    `(deny file-write-unlink ${filters('path-ancestors', [...gitFiles, ...directories])})`,
  ];
}

/** Builds the Seatbelt profile that confines one kind of tool call. */
export function seatbeltProfile(
  policy: SandboxPolicy,
  {
    workspace,
    temporary,
    runtimePaths,
    privatePaths,
    skillPaths,
    userFiles,
    hookPaths,
    network,
  }: {
    readonly workspace: string;
    readonly temporary: string;
    readonly runtimePaths: ReadonlyArray<string>;
    readonly privatePaths: ReadonlyArray<string>;
    /** Skill directories to keep readable, even inside a private path. */
    readonly skillPaths: ReadonlyArray<string>;
    /** Files outside the workspace that common tools need to read. */
    readonly userFiles: ReadonlyArray<string>;
    /** Directories in the workspace that hold Git hooks outside `.git/hooks`. */
    readonly hookPaths: ReadonlyArray<string>;
    readonly network: boolean;
  },
): string {
  const readDirectories = pathVariants([
    workspace,
    temporary,
    ...systemDirectories,
    ...runtimePaths,
    ...policy.extraReadPaths,
    ...skillPaths,
  ]);
  const readFiles = pathVariants([...systemFiles, ...userFiles]);
  const hidden = pathVariants(privatePaths);
  const denied = pathVariants([
    ...policy.deniedPaths,
    ...(policy.redactionFile === null ? [] : [policy.redactionFile]),
  ]);
  const credentials = credentialPaths.replaceAll(
    /[a-z]/gu,
    (letter) => `[${letter}${letter.toUpperCase()}]`,
  );
  return [
    '(version 1)',
    '(deny default)',
    '(import "dyld-support.sb")',
    '(allow process-exec process-fork sysctl-read)',
    '(deny sysctl-read (sysctl-name "kern.procargs" "kern.procargs2"))',
    '(allow signal (target self children))',
    '(allow file-read-metadata file-test-existence (literal "/etc" "/tmp" "/var" "/run" "/private/etc/static"))',
    `(allow file-read-metadata file-test-existence ${filters('path-ancestors', [...readDirectories, ...readFiles])})`,
    `(allow file-read* file-test-existence file-map-executable ${filters('subpath', readDirectories)} ${filters('literal', readFiles)})`,
    `(allow file-write* ${filters('subpath', [workspace, temporary])})`,
    '(allow file-write-data (literal "/dev/null"))',
    ...(network
      ? [
          '(allow network-outbound (remote ip))',
          '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
          '(allow network-bind network-inbound (local ip))',
          // Cleanup kills the process group, so a daemon in its own session would keep its network access.
          '(deny syscall-unix (syscall-number SYS_setsid))',
        ]
      : []),
    ...(policy.protectRepository ? repositoryRules(workspace, hookPaths) : []),
    ...denyAccess(hidden),
    ...(skillPaths.length > 0
      ? [
          `(allow file-read* file-test-existence ${filters('subpath', pathVariants(skillPaths))})`,
        ]
      : []),
    `(deny file-read* file-test-existence file-map-executable file-write* (regex #"${credentials}"))`,
    '(allow file-read* file-test-existence (literal "/etc/ssl/cert.pem" "/private/etc/ssl/cert.pem"))',
    ...denyAccess(denied),
  ].join('\n');
}

/**
 * Extends a profile for language servers. nixd ends when it cannot look for
 * Rosetta or signal its parent.
 */
export function serverProfile(profile: string): string {
  return [
    profile,
    '(allow signal (target same-sandbox))',
    '(allow file-read-metadata (literal "/Library/Apple/usr/libexec/oah/libRosettaRuntime"))',
  ].join('\n');
}
