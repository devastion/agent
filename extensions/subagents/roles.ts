import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';
import { bundledDirectory, isRecord } from '@devastion/lib';

const readOnlyTools = ['read', 'grep', 'find', 'ls'];
const writeTools = ['edit', 'write', 'bash'];
const allowedTools = new Set([...readOnlyTools, ...writeTools]);

export function isTestRole(name: string) {
  return name === 'tester' || name === 'test-writer';
}

export type Role = {
  name: string;
  description: string;
  model: string | undefined;
  tools: Array<string>;
  prompt: string;
  canWrite: boolean;
  source?: string;
  skills?: Array<string>;
};

function requiredText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a nonempty string`);
  }
  return value.trim();
}

function roleTools(value: unknown): Array<string> {
  if (value === undefined) {
    return [...readOnlyTools];
  }
  if (!Array.isArray(value)) {
    throw new Error('tools must be a YAML list of tool names');
  }
  const tools = new Set<string>();
  for (const name of value as Array<unknown>) {
    if (typeof name !== 'string' || !allowedTools.has(name)) {
      throw new Error(`tools may contain only ${[...allowedTools].join(', ')}`);
    }
    tools.add(name);
  }
  return [...tools];
}

async function loadDirectory(
  directory: string,
  permitsTool: (name: string) => boolean,
) {
  const roles = new Map<string, Role | undefined>();
  const diagnostics: Array<string> = [];
  try {
    const files = await readdir(directory, { withFileTypes: true });
    files.sort((left, right) => left.name.localeCompare(right.name));
    for (const file of files) {
      if (
        !file.name.endsWith('.md') ||
        !(file.isFile() || file.isSymbolicLink())
      ) {
        continue;
      }
      const path = join(directory, file.name);
      try {
        const { frontmatter, body } = parseFrontmatter(
          await readFile(path, 'utf8'),
        );
        if (!isRecord(frontmatter)) {
          throw new Error('frontmatter must contain named fields');
        }
        const name = requiredText(frontmatter['name'], 'name');
        if (!/^[\w-]+$/u.test(name)) {
          throw new Error(
            'name may contain only letters, digits, underscores, and hyphens',
          );
        }
        if (roles.has(name)) {
          roles.set(name, undefined);
          throw new Error(`duplicate role name "${name}"`);
        }
        roles.set(name, undefined);
        const description = requiredText(
          frontmatter['description'],
          'description',
        );
        const model = frontmatter['model'];
        if (
          model !== undefined &&
          (typeof model !== 'string' || !/^[^\s/]+\/\S+$/u.test(model))
        ) {
          throw new Error('model must use provider/model-id form');
        }
        const requestedTools = roleTools(frontmatter['tools']);
        if (isTestRole(name) && requestedTools.includes('bash')) {
          throw new Error(`${name} cannot use bash`);
        }
        const tools = requestedTools.filter(permitsTool);
        const requested: unknown = frontmatter['skills'] ?? [];
        if (!Array.isArray(requested)) {
          throw new Error('skills must be a YAML list of names');
        }
        const skills = [
          ...new Set(
            requested.map((item: unknown) => requiredText(item, 'skill')),
          ),
        ];
        roles.set(name, {
          source: path,
          skills,
          name,
          description,
          model,
          tools,
          prompt: body.trim(),
          canWrite: tools.some((tool) => writeTools.includes(tool)),
        });
      } catch (error) {
        diagnostics.push(
          `${path}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    )) {
      diagnostics.push(
        `${directory}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { roles, diagnostics };
}

export async function discoverRoles(
  agentDir: string,
  cwd: string,
  trusted: boolean,
  permitsTool: (name: string) => boolean,
  rolesDir?: string | null,
) {
  const directories = [
    rolesDir ?? bundledDirectory('roles'),
    join(agentDir, 'agents'),
  ];
  if (trusted) {
    directories.push(
      join(cwd, '.pi', 'agents'),
      join(cwd, '.agents', 'agents'),
    );
  }
  const roles = new Map<string, Role | undefined>();
  const diagnostics: Array<string> = [];
  for (const directory of directories) {
    const loaded = await loadDirectory(directory, permitsTool);
    for (const [name, role] of loaded.roles) {
      roles.set(name, role);
    }
    diagnostics.push(...loaded.diagnostics);
  }
  return { roles, diagnostics };
}
