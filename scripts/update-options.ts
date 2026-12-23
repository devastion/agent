import { writeFile } from 'node:fs/promises';
import { extensionConfig } from '../extensions/config.ts';

await writeFile(
  new URL('../nix/extension-options.json', import.meta.url),
  JSON.stringify(extensionConfig, undefined, 2) + '\n',
);
