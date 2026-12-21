import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { bundledDirectory } from '@devastion/lib';
import { parseArgs } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function prompts(pi: ExtensionAPI) {
  if (parseArgs(process.argv.slice(2)).noPromptTemplates) {
    return;
  }
  pi.on('resources_discover', () => {
    const directory = bundledDirectory('prompts');
    const names = new Set(pi.getCommands().map((command) => command.name));
    return {
      promptPaths: readdirSync(directory)
        .values()
        .filter((name) => name.endsWith('.md') && !names.has(name.slice(0, -3)))
        .map((name) => join(directory, name))
        .toArray(),
    };
  });
}
