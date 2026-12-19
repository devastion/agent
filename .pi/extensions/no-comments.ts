import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { parseSync } from 'vite-plus';
import { Lexer } from 'yaml';
import { pathInput, projectPath } from '../lib/project-path.ts';

export type Comment = { line: number; text: string };

const SCRIPT_EXTENSIONS = new Set([
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
]);
const YAML_EXTENSIONS = new Set(['.yml', '.yaml']);
const EXEMPT = [
  /^dist\//,
  /^node_modules\//,
  /^\.specify\//,
  /^\.pi\/prompts\//,
  /(^|\/)pnpm-lock\.yaml$/,
];
const YAML_CONTROL_TOKENS = new Set(['\u0002', '\u001f']);
const MAX_TEXT = 80;

export function isExempt(rel: string): boolean {
  return EXEMPT.some((pattern) => pattern.test(rel));
}

export function findComments(
  path: string,
  source: string,
): Array<Comment> | undefined {
  const extension = extname(path);
  if (SCRIPT_EXTENSIONS.has(extension)) {
    return toComments(
      source,
      parseSync(path, source).comments.map((comment) => [
        comment.start,
        comment.end,
      ]),
    );
  }
  if (YAML_EXTENSIONS.has(extension)) {
    return toComments(source, yamlComments(source));
  }
  if (extension === '.nix') {
    return toComments(source, nixComments(source));
  }
  return undefined;
}

export function report(rel: string, comments: Array<Comment>): string {
  return [
    `no-comments: the change was applied, but ${rel} contains comments. Constitution principle I bans comments in project-owned code; remove them and carry the intent in names, types or tests:`,
    ...comments.map((comment) => `- line ${comment.line}: ${comment.text}`),
  ].join('\n');
}

export async function commentReport(
  cwd: string,
  toolName: string,
  input: unknown,
): Promise<string | undefined> {
  const path = pathInput(input);
  if (toolName !== 'edit' && toolName !== 'write') {
    return undefined;
  }
  const rel = path === undefined ? undefined : projectPath(cwd, path);
  if (rel === undefined || isExempt(rel)) {
    return undefined;
  }
  const comments = findComments(rel, await readFile(join(cwd, rel), 'utf8'));
  return comments === undefined || comments.length === 0
    ? undefined
    : report(rel, comments);
}

export default function noComments(pi: ExtensionAPI): void {
  pi.on('tool_result', async (event, ctx) => {
    if (event.isError) {
      return undefined;
    }
    const message = await commentReport(ctx.cwd, event.toolName, event.input);
    if (message === undefined) {
      return undefined;
    }
    const content = [
      ...event.content,
      { type: 'text' as const, text: message },
    ];
    return event.structuredContent === undefined
      ? { content }
      : { content, structuredContent: event.structuredContent };
  });
}

function toComments(
  source: string,
  spans: Array<[number, number]>,
): Array<Comment> {
  return spans.map(([start, end]) => {
    const text = source.slice(start, end).split('\n')[0] ?? '';
    return {
      line: source.slice(0, start).split('\n').length,
      text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text,
    };
  });
}

function yamlComments(source: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let offset = 0;
  for (const token of new Lexer().lex(source)) {
    if (YAML_CONTROL_TOKENS.has(token)) {
      continue;
    }
    if (token.startsWith('#')) {
      spans.push([offset, offset + token.length]);
    }
    offset += token.length;
  }
  return spans;
}

export function nixComments(source: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let index = 0;

  function code(insideInterpolation: boolean): void {
    let depth = 0;
    while (index < source.length) {
      const char = source[index];
      if (char === '#') {
        const end = source.indexOf('\n', index);
        const stop = end === -1 ? source.length : end;
        spans.push([index, stop]);
        index = stop;
      } else if (source.startsWith('/*', index)) {
        const end = source.indexOf('*/', index + 2);
        const stop = end === -1 ? source.length : end + 2;
        spans.push([index, stop]);
        index = stop;
      } else if (char === '"') {
        index += 1;
        string('"');
      } else if (source.startsWith("''", index)) {
        index += 2;
        string("''");
      } else if (char === '{') {
        depth += 1;
        index += 1;
      } else if (char === '}') {
        index += 1;
        if (insideInterpolation && depth === 0) {
          return;
        }
        depth -= 1;
      } else {
        index += 1;
      }
    }
  }

  function string(close: '"' | "''"): void {
    while (index < source.length) {
      if (close === '"' && source[index] === '\\') {
        index += 2;
      } else if (close === "''" && source.startsWith("''\\", index)) {
        index += 4;
      } else if (
        close === "''" &&
        (source.startsWith("'''", index) || source.startsWith("''$", index))
      ) {
        index += 3;
      } else if (source.startsWith('${', index)) {
        index += 2;
        code(true);
      } else if (source.startsWith(close, index)) {
        index += close.length;
        return;
      } else {
        index += 1;
      }
    }
  }

  code(false);
  return spans;
}
