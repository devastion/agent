import { basename, join } from 'node:path';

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
