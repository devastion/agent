import type { SessionInfo } from '@earendil-works/pi-coding-agent';

export type SearchableSession = Pick<
  SessionInfo,
  'path' | 'id' | 'name' | 'firstMessage' | 'allMessagesText' | 'modified'
>;

export interface SessionMatch {
  path: string;
  id: string;
  title: string;
  modified: Date;
  snippets: Array<string>;
}

const maxOccurrences = 50;
const maxSnippets = 3;
const snippetContext = 100;

function occurrences(text: string, term: string) {
  let count = 0;
  for (
    let index = text.indexOf(term);
    index !== -1 && count < maxOccurrences;
    index = text.indexOf(term, index + term.length)
  ) {
    count++;
  }
  return count;
}

export function searchSessions(
  sessions: ReadonlyArray<SearchableSession>,
  query: string,
  limit: number,
): Array<SessionMatch> {
  const terms = [
    ...new Set(
      query
        .toLowerCase()
        .split(/\s+/u)
        .filter((term) => term.length >= 2),
    ),
  ];
  if (!terms.length) {
    return [];
  }
  const scored = sessions.flatMap((session) => {
    const text = session.allMessagesText.toLowerCase();
    const matched = terms.filter((term) => text.includes(term));
    if (!matched.length) {
      return [];
    }
    const score =
      matched.length * 1000 +
      matched.reduce((sum, term) => sum + occurrences(text, term), 0);
    return [{ session, text, matched, score }];
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.session.modified.getTime() - a.session.modified.getTime(),
  );
  return scored.slice(0, limit).map(({ session, text, matched }) => ({
    path: session.path,
    id: session.id,
    title: session.name ?? session.firstMessage.slice(0, 80),
    modified: session.modified,
    snippets: matched.slice(0, maxSnippets).map((term) => {
      const index = text.indexOf(term);
      return session.allMessagesText
        .slice(
          Math.max(0, index - snippetContext),
          index + term.length + snippetContext,
        )
        .replaceAll(/\s+/gu, ' ')
        .trim();
    }),
  }));
}
