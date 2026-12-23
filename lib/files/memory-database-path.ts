import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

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
