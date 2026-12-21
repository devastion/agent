import { join } from 'node:path';
import { bundledDirectory } from '@devastion/lib';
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

export function bundledSkills(pi: ExtensionAPI, names: Set<string>) {
  if (parseArgs(process.argv.slice(2)).noSkills) {
    return;
  }
  pi.on('resources_discover', () => {
    const directory = bundledDirectory('skills');
    const existing = new Set(
      pi
        .getCommands()
        .filter(({ source }) => source === 'skill')
        .map(({ name }) => name),
    );
    return {
      skillPaths: names
        .values()
        .filter((name) => !existing.has(`skill:${name}`))
        .map((name) => join(directory, name, 'SKILL.md'))
        .toArray(),
    };
  });
}
