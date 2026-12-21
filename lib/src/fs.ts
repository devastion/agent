import { readFile } from 'node:fs/promises';
import { hasErrorCode } from './record.ts';

export async function readTextIfExists(
  path: string,
): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }
}
