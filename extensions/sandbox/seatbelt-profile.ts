import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { hasErrorCode } from '@devastion/lib/diagnostics';
import { credentialPathPatternSource } from '@devastion/lib/files';
import { absolutePath } from './policy.ts';
import type { SandboxPolicy } from './policy.ts';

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

        `(deny file-write-unlink ${filters('path-ancestors', paths)})`,
      ];
}

export const repositoryProtection = {
  files: ['.git', '.git/config', '.git/config.worktree', '.git/commondir'],
  directories: ['.git/hooks', '.agents', '.pi'],
};

function repositoryRules(
  workspace: string,
  hookPaths: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const git = join(workspace, '.git');
  const gitFiles = pathVariants(
    repositoryProtection.files.map((file) => join(workspace, file)),
  );
  const directories = pathVariants([
    ...repositoryProtection.directories.map((dir) => join(workspace, dir)),
    ...hookPaths,
  ]);

  const nested = filters(
    'subpath',
    pathVariants([join(git, 'modules'), join(git, 'worktrees')]),
  );
  return [
    `(deny file-write* ${filters('literal', gitFiles)} ${filters('subpath', directories)})`,
    `(deny file-write* (require-all (require-any ${nested}) (regex #"/(hooks|config|config\\.worktree|commondir)(/|$)")))`,

    `(deny file-write-unlink (require-all (require-any ${nested}) (vnode-type DIRECTORY) (require-not (regex #"/(objects|refs|logs|rebase-merge|rebase-apply|sequencer)(/|$)"))))`,
    `(deny file-write-unlink ${filters('path-ancestors', [...gitFiles, ...directories])})`,
  ];
}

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

    readonly skillPaths: ReadonlyArray<string>;

    readonly userFiles: ReadonlyArray<string>;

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
  const credentials = credentialPathPatternSource.replaceAll(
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

export function serverProfile(profile: string): string {
  return [
    profile,
    '(allow signal (target same-sandbox))',
    '(allow file-read-metadata (literal "/Library/Apple/usr/libexec/oah/libRosettaRuntime"))',
  ].join('\n');
}
