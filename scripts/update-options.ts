import { readFile, writeFile } from 'node:fs/promises';
import { extensionConfig } from '../extensions/config.ts';

const file = new URL('../nix/extension-options.json', import.meta.url);
const schema = JSON.stringify(extensionConfig, undefined, 2) + '\n';

if (process.argv.includes('--check')) {
  if ((await readFile(file, 'utf8')) !== schema) {
    throw new Error(
      'nix/extension-options.json is stale. Run pnpm run update:options.',
    );
  }
} else {
  await writeFile(file, schema);
}
