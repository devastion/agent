import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export function bundledDirectory(resource: 'prompts' | 'roles' | 'skills') {
  // The CLI bundles this module into dist/ alongside the copied resources.
  if (basename(import.meta.dirname) === 'dist') {
    return join(import.meta.dirname, resource);
  }
  return join(
    import.meta.dirname,
    '../..',
    resource === 'roles' ? 'agents' : resource,
  );
}

export function projectPath(cwd: string, path: string): string | undefined {
  const expanded = path.replace(/^@/u, '').replace(/^~(?=$|\/)/u, homedir());
  const rel = relative(cwd, resolve(cwd, expanded));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`)) {
    return undefined;
  }
  return isAbsolute(rel) ? undefined : rel.split(sep).join('/');
}

export function resolveToolPath(input: string, cwd: string) {
  let path = input
    .replaceAll(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu, ' ')
    .replace(/^@/u, '');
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

export function privateComponent(part: string) {
  return /^(?!\.sops\.ya?ml$)(?:\.env.*|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pypirc|\.configstore|auth\.json|credentials(?:\.json|\.db)?|application_default_credentials\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|.*\.(?:pem|key|p12|pfx|keychain(?:-db)?)|keychains|sops|.*\.sops(?:\..*)?|secrets?\.ya?ml)$/iu.test(
    part,
  );
}

export function privatePath(path: string) {
  return (
    path.split(/[\\/]/u).some(privateComponent) ||
    /(?:^|[\\/])\.config[\\/](?:gh|op)(?:[\\/]|$)/iu.test(path) ||
    /(?:^|\/)gcloud\/(?:application_default_credentials\.json|credentials\.db)$/iu.test(
      path,
    )
  );
}

export function pathInput(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('path' in input)) {
    return undefined;
  }
  return typeof input.path === 'string' ? input.path : undefined;
}
