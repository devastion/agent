import { describe, expect, it } from 'vite-plus/test';
import { searchSessions } from '../../extensions/history/search.ts';
import type { SearchableSession } from '../../extensions/history/search.ts';

function session(
  id: string,
  text: string,
  modified = '2025-01-01',
  name?: string,
): SearchableSession {
  return {
    id,
    path: `/sessions/${id}.jsonl`,
    firstMessage: `first message of ${id}`,
    allMessagesText: text,
    modified: new Date(modified),
    ...(name ? { name } : null),
  };
}

describe('searchSessions', () => {
  it('ranks sessions by the number of matched terms', () => {
    const results = searchSessions(
      [
        session('one', 'sandbox sandbox sandbox sandbox'),
        session('both', 'the sandbox policy changed'),
        session('none', 'unrelated'),
      ],
      'Sandbox POLICY',
      5,
    );
    expect(results.map((result) => result.id)).toEqual(['both', 'one']);
  });

  it('breaks ties by the most recent change', () => {
    const results = searchSessions(
      [
        session('old', 'sandbox', '2024-01-01'),
        session('new', 'sandbox', '2025-06-01'),
      ],
      'sandbox',
      5,
    );
    expect(results.map((result) => result.id)).toEqual(['new', 'old']);
  });

  it('ignores one-character terms', () => {
    expect(searchSessions([session('a', 'a b c')], 'a b', 5)).toEqual([]);
  });

  it('returns excerpts around the match', () => {
    const text = `${'x '.repeat(200)}the checkpoint restore failed${' y'.repeat(200)}`;
    const [result] = searchSessions([session('a', text)], 'restore', 5);
    expect(result?.snippets).toHaveLength(1);
    expect(result?.snippets[0]).toContain('the checkpoint restore failed');
    expect(result?.snippets[0]?.length).toBeLessThanOrEqual(207);
  });

  it('uses the session name as the title when set', () => {
    const [named] = searchSessions(
      [session('a', 'sandbox', '2025-01-01', 'Sandbox work')],
      'sandbox',
      5,
    );
    const [unnamed] = searchSessions([session('b', 'sandbox')], 'sandbox', 5);
    expect(named?.title).toBe('Sandbox work');
    expect(unnamed?.title).toBe('first message of b');
  });

  it('respects the limit', () => {
    const sessions = Array.from({ length: 8 }, (_, index) =>
      session(String(index), 'sandbox'),
    );
    expect(searchSessions(sessions, 'sandbox', 3)).toHaveLength(3);
  });
});
