import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { hasErrorCode } from '../diagnostics/records-and-errors.ts';

export function bundledDirectory(resource: 'prompts' | 'roles' | 'skills') {
  if (basename(import.meta.dirname) === 'dist') {
    return join(import.meta.dirname, resource);
  }
  return join(
    import.meta.dirname,
    '../..',
    resource === 'roles' ? 'agents' : resource,
  );
}

export function projectRelativePath(
  cwd: string,
  path: string,
): string | undefined {
  const expanded = path.replace(/^~(?=$|\/)/u, homedir());
  const rel = relative(cwd, resolve(cwd, expanded));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`)) {
    return undefined;
  }
  return isAbsolute(rel) ? undefined : rel.split(sep).join('/');
}

export function resolveToolPath(input: string, cwd: string) {
  let path = input;
  if (path === '~' || path.startsWith('~/')) {
    path = join(homedir(), path.slice(2));
  }
  if (path.startsWith('file://')) {
    path = fileURLToPath(path);
  }
  return resolve(cwd, path);
}

export function isPathWithin(parent: string, child: string) {
  const rel = relative(resolve(parent), resolve(child));
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  );
}

export const credentialPathPatternSource = String.raw`(^|/)(\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pypirc|\.configstore|\.env[^/]*|keychains|auth\.json|credentials(\.json|\.db)?|application_default_credentials\.json|id_(rsa|dsa|ecdsa|ed25519)(_sk)?|[^/]*\.(pem|key|p12|pfx|keychain(-db)?)|sops|[^/]*\.sops(\.[^/]*)?|secrets?\.ya?ml)(/|$)|(^|/)\.config/(gh|op)(/|$)`;

const credentialPattern = new RegExp(credentialPathPatternSource, 'iu');

export function isPrivatePath(path: string) {
  return credentialPattern.test(path.replaceAll('\\', '/'));
}

export async function classifyProjectFile(
  cwd: string,
  path: string | undefined,
): Promise<'file' | 'missing' | 'linked' | 'refused'> {
  const parts = path?.split('/') ?? [];
  if (
    !path ||
    projectRelativePath(cwd, path) !== path ||
    parts.some((part) => part.toLowerCase() === '.git') ||
    isPrivatePath(path) ||
    /[\p{Cc}\p{Cf}]/u.test(path)
  ) {
    return 'refused';
  }
  let current = cwd;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current).catch((error: unknown) => {
      if (hasErrorCode(error, 'ENOENT')) {
        return undefined;
      }
      throw error;
    });
    if (!info) {
      return 'missing';
    }
    if (
      info.isSymbolicLink() ||
      (index === parts.length - 1 && (!info.isFile() || info.nlink !== 1))
    ) {
      return 'linked';
    }
  }
  return 'file';
}

export function pathFromToolInput(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('path' in input)) {
    return undefined;
  }
  return typeof input.path === 'string' ? input.path : undefined;
}

export function memoryDatabasePath(
  configuredPath: string | null | undefined,
  dataHome = process.env['XDG_DATA_HOME'],
  home = homedir(),
): string {
  if (configuredPath !== null && configuredPath !== undefined) {
    if (!isAbsolute(configuredPath)) {
      throw new Error('Memory database path must be absolute.');
    }
    return configuredPath;
  }
  const directory =
    dataHome && isAbsolute(dataHome) ? dataHome : join(home, '.local', 'share');
  return join(directory, 'agent', 'memory.db');
}
