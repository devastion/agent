import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { bundledDirectory } from '@devastion/lib/files';
import { parseArgs } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import groups from '../skills/groups.json' with { type: 'json' };

const catalog = new Map(Object.entries(groups));

export function selectedSkills(options: {
  groups?: Array<string>;
  include?: Array<string>;
  exclude?: Array<string>;
}) {
  const names = new Set<string>();
  for (const group of options.groups ?? []) {
    const members = catalog.get(group);
    if (!members) {
      throw new Error(`Unknown bundled skill group: ${group}`);
    }
    for (const name of members) {
      names.add(name);
    }
  }
  const available = new Set(Object.values(groups).flat());
  for (const name of [...(options.include ?? []), ...(options.exclude ?? [])]) {
    if (!available.has(name)) {
      throw new Error(`Unknown bundled skill: ${name}`);
    }
  }
  return names
    .union(new Set(options.include))
    .difference(new Set(options.exclude));
}

export function bundle(
  pi: ExtensionAPI,
  selected: Set<string>,
  promptsEnabled = true,
) {
  const { noSkills, noPromptTemplates } = parseArgs(process.argv.slice(2));
  pi.on('resources_discover', () => {
    const directory = bundledDirectory('skills');
    const commands = pi.getCommands();
    const existingSkills = new Set(
      commands
        .values()
        .filter(({ source }) => source === 'skill')
        .map(({ name }) => name)
        .toArray(),
    );
    const existingPrompts = new Set(commands.map(({ name }) => name));
    return {
      skillPaths: noSkills
        ? []
        : selected
            .values()
            .filter((name) => !existingSkills.has(`skill:${name}`))
            .map((name) => join(directory, name, 'SKILL.md'))
            .toArray(),
      promptPaths:
        noPromptTemplates || !promptsEnabled
          ? []
          : readdirSync(bundledDirectory('prompts'))
              .values()
              .filter((name) => name.endsWith('.md'))
              .filter((name) => !existingPrompts.has(name.slice(0, -3)))
              .map((name) => join(bundledDirectory('prompts'), name))
              .toArray(),
    };
  });
}
