import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export function projectPath(cwd: string, path: string): string | undefined {
  const expanded = path.replace(/^@/, '').replace(/^~(?=$|\/)/, homedir());
  const rel = relative(cwd, resolve(cwd, expanded));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`)) {
    return undefined;
  }
  return isAbsolute(rel) ? undefined : rel.split(sep).join('/');
}

export function pathInput(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('path' in input)) {
    return undefined;
  }
  return typeof input.path === 'string' ? input.path : undefined;
}
