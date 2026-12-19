import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  commentReport,
  findComments,
  isExempt,
  nixComments,
} from '../extensions/no-comments.ts';

function project(files: Record<string, string>): string {
  const cwd = mkdtempSync(join(tmpdir(), 'no-comments-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  return cwd;
}

function lines(comments: ReturnType<typeof findComments>): Array<number> {
  return (comments ?? []).map((comment) => comment.line);
}

describe('findComments for TypeScript and JavaScript', () => {
  it('finds line and block comments with their line numbers', () => {
    const source = 'const a = 1; // one\n/* two\n three */\nexport { a };\n';
    expect(findComments('x.ts', source)).toEqual([
      { line: 1, text: '// one' },
      { line: 2, text: '/* two' },
    ]);
  });

  it('ignores comment-like text inside strings, templates and regular expressions', () => {
    const source = [
      "const url = 'http://example.com // not a comment';",
      'const block = `/* not a comment */`;',
      String.raw`const re = /\/\/x/;`,
      '',
    ].join('\n');
    expect(findComments('x.ts', source)).toEqual([]);
  });

  it('ignores the hashbang line but finds comments after it', () => {
    const source = '#!/usr/bin/env node\n// real\n';
    expect(findComments('cli.ts', source)).toEqual([
      { line: 2, text: '// real' },
    ]);
  });

  it('finds JSX comments', () => {
    expect(
      lines(findComments('view.tsx', 'x = <div>{/* hi */}</div>;')),
    ).toEqual([1]);
  });

  it('truncates long comment text to a single line', () => {
    const long = `// ${'x'.repeat(200)}`;
    const [comment] = findComments('x.ts', `${long}\n`) ?? [];
    expect(comment?.text.length).toBeLessThanOrEqual(81);
    expect(comment?.text.endsWith('…')).toBe(true);
  });
});

describe('findComments for YAML', () => {
  it('finds full-line and trailing comments', () => {
    const source = 'name: CI # trailing\n# top\nrun: go\n';
    expect(findComments('ci.yml', source)).toEqual([
      { line: 1, text: '# trailing' },
      { line: 2, text: '# top' },
    ]);
  });

  it('ignores hash signs inside quoted scalars, plain scalars and block scalars', () => {
    const source = [
      "url: 'a # b'",
      'anchor: "#q"',
      'plain: a#b',
      'block: |',
      '  # literal text',
      '  echo',
      '',
    ].join('\n');
    expect(findComments('ci.yml', source)).toEqual([]);
  });

  it('finds comments after document markers and inside flow collections', () => {
    const source = '---\n# doc\na: [1, # flow\n  2]\n...\n';
    expect(lines(findComments('x.yaml', source))).toEqual([2, 3]);
  });
});

describe('findComments for Nix', () => {
  it('finds line and block comments', () => {
    const source = '# top\n{ a = 1; /* inline */ b = 2; }\n';
    expect(nixComments(source)).toEqual([
      [0, 5],
      [15, 27],
    ]);
  });

  it('ignores hash signs in strings and indented strings', () => {
    const source = "{ a = \"# no\"; b = ''\n  # no either\n''; }";
    expect(nixComments(source)).toEqual([]);
  });

  it('keeps scanning after an interpolation inside a string', () => {
    const source = '{ a = "${ f { x = 1; } } # no"; # yes\n}';
    expect(nixComments(source)).toEqual([
      [source.indexOf('# yes'), source.indexOf('\n}')],
    ]);
  });

  it('ignores escaped quotes and escaped interpolation', () => {
    const source = '{ a = "\\" # no"; b = "\\${x}"; }';
    expect(nixComments(source)).toEqual([]);
  });
});

describe('findComments scope', () => {
  it('returns undefined for file types it does not check', () => {
    expect(findComments('README.md', '# heading\n')).toBeUndefined();
  });
});

describe('isExempt', () => {
  it.each([
    'dist/cli.mjs',
    'node_modules/x/index.js',
    '.specify/memory/constitution.md',
    '.pi/prompts/speckit.plan.md',
    'pnpm-lock.yaml',
    'packages/app/pnpm-lock.yaml',
  ])('exempts %s', (path) => {
    expect(isExempt(path)).toBe(true);
  });

  it('does not exempt project source', () => {
    expect(isExempt('extensions/index.ts')).toBe(false);
    expect(isExempt('.pi/extensions/no-comments.ts')).toBe(false);
  });
});

describe('commentReport', () => {
  it('reports comments written by an edit or write call', async () => {
    const cwd = project({ 'src/a.ts': 'const a = 1; // bad\n' });
    const report = await commentReport(cwd, 'edit', { path: 'src/a.ts' });
    expect(report).toContain('no-comments:');
    expect(report).toContain('src/a.ts');
    expect(report).toContain('- line 1: // bad');
  });

  it('returns nothing for clean files', async () => {
    const cwd = project({ 'src/a.ts': 'export const a = 1;\n' });
    expect(
      await commentReport(cwd, 'write', { path: 'src/a.ts' }),
    ).toBeUndefined();
  });

  it('skips exempt, out-of-project, unsupported and other-tool calls', async () => {
    const cwd = project({
      'dist/cli.mjs': '// generated\n',
      'notes.md': '# heading\n',
    });
    expect(
      await commentReport(cwd, 'edit', { path: 'dist/cli.mjs' }),
    ).toBeUndefined();
    expect(
      await commentReport(cwd, 'edit', { path: 'notes.md' }),
    ).toBeUndefined();
    expect(
      await commentReport(cwd, 'edit', { path: '/elsewhere/x.ts' }),
    ).toBeUndefined();
    expect(
      await commentReport(cwd, 'bash', { command: 'cat dist/cli.mjs' }),
    ).toBeUndefined();
  });
});
