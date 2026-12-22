import { basename } from 'node:path';
import { resolveSource, searchSkills } from 'skills';
import type { SkillInfo } from 'skills';

export const skillCommands = [
  'find',
  'add',
  'list',
  'remove',
  'update',
] as const;
export type SkillCommand = (typeof skillCommands)[number];

export function parseSkillCommand(input: string): {
  kind: SkillCommand;
  arg: string;
} {
  const text = input.trim();
  const head = text.split(/\s/u, 1)[0];
  const kind =
    head === 'ls'
      ? 'list'
      : head === 'rm'
        ? 'remove'
        : skillCommands.find((item) => item === head);
  return kind && head
    ? { kind, arg: text.slice(head.length).trim() }
    : { kind: 'find', arg: text };
}

const repoPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/iu;

export interface SkillReference {
  repo: string;
  skill?: string;
}

export function parseSkillSource(text: string): SkillReference {
  const input = text.trim();
  let repo: string;
  let skill: string | undefined;
  if (input.startsWith('https://')) {
    const url = new URL(input);
    const host = url.hostname;
    const directory = host === 'skills.sh' || host === 'www.skills.sh';
    const parts = url.pathname.replace(/\/$/u, '').split('/').slice(1);
    if (
      (!directory && host !== 'github.com') ||
      url.username ||
      url.password ||
      url.port ||
      parts.length < 2 ||
      parts.length > (directory ? 3 : 2)
    ) {
      throw sourceError();
    }
    const [owner, name, slug] = parts.map((part) => decodeURIComponent(part));
    if (directory && owner === 'p') {
      throw sourceError();
    }
    repo = `${owner}/${directory ? name : name?.replace(/\.git$/iu, '')}`;
    skill = slug;
  } else {
    const at = input.indexOf('@');
    repo = at < 0 ? input : input.slice(0, at);
    skill = at < 0 ? undefined : input.slice(at + 1);
  }
  if (
    !repoPattern.test(repo) ||
    /\/\.{1,2}$/u.test(repo) ||
    (skill !== undefined && (!skill.trim() || /[/@\p{Cc}]/u.test(skill)))
  ) {
    throw sourceError();
  }
  return {
    repo: repo.toLowerCase(),
    ...(skill === undefined ? null : { skill }),
  };
}

function sourceError() {
  return new Error(
    'Use owner/repo, owner/repo@skill, or a GitHub or skills.sh link.',
  );
}

function slug(name: string) {
  return name.toLowerCase().replaceAll(/[^a-z\d._]+/gu, '-');
}

export function matchSkill(
  items: ReadonlyArray<SkillInfo>,
  name: string,
): SkillInfo {
  const exact = items.find((item) => item.name === name);
  if (exact) {
    return exact;
  }
  const normalized = slug(name);
  const hits = items.filter(
    (item) =>
      slug(item.name) === normalized ||
      (item.path && basename(item.path) === name),
  );
  const [hit] = hits;
  if (hits.length !== 1 || !hit) {
    throw new Error(
      hits.length
        ? `Several skills match "${name}". Use an exact name.`
        : `No skill named "${name}".`,
    );
  }
  return hit;
}

export async function searchSkillCatalog(query: string, signal: AbortSignal) {
  const { skills } = await searchSkills(query, {
    limit: 20,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  return skills.map((hit) => {
    try {
      return { ...hit, reference: parseSkillSource(hit.source) };
    } catch {
      return { ...hit, reference: undefined };
    }
  });
}

export function fetchSkillSource(
  repo: string,
  cwd: string,
  signal: AbortSignal,
) {
  return resolveSource(`https://github.com/${parseSkillSource(repo).repo}`, {
    cwd,
    signal,
  });
}
