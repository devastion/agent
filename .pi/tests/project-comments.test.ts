import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { findComments, isExempt } from '../extensions/no-comments.ts';

const root = join(import.meta.dirname, '..', '..');
const skippedDirectories = new Set([
  '.direnv',
  '.git',
  '.specify',
  '.vite-hooks',
  'coverage',
  'dist',
  'node_modules',
]);

function projectFiles(directory: string): Array<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return skippedDirectories.has(entry.name) ? [] : projectFiles(path);
    }
    return entry.isFile() ? [path] : [];
  });
}

describe('project-owned files', () => {
  it('contain no comments (constitution principle I)', () => {
    const violations = projectFiles(root).flatMap((path) => {
      const rel = relative(root, path).split('\\').join('/');
      if (isExempt(rel)) {
        return [];
      }
      const comments = findComments(rel, readFileSync(path, 'utf8')) ?? [];
      return comments.map(
        (comment) => `${rel}:${comment.line} ${comment.text}`,
      );
    });
    expect(violations).toEqual([]);
  });
});
