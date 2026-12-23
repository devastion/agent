import { sessionSecretMask } from '@devastion/lib/permissions';
import { chooseOptionIndex, sanitizeTerminalText } from '@devastion/lib/ui';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { searchSessions } from './search.ts';

async function earlierSessions(
  ctx: ExtensionContext,
  query: string,
  limit: number,
  signal?: AbortSignal,
) {
  const sessions = await SessionManager.list(
    ctx.cwd,
    ctx.sessionManager.getSessionDir(),
    undefined,
    signal,
  );
  const current = ctx.sessionManager.getSessionFile();
  return searchSessions(
    sessions.filter((session) => session.path !== current),
    query,
    limit,
  );
}

const date = (value: Date) => value.toISOString().slice(0, 10);

export default function history(pi: ExtensionAPI) {
  const mask = (text: string) => sessionSecretMask(pi.events).mask(text);

  pi.registerTool({
    name: 'session_search',
    label: 'Session search',
    promptSnippet: 'Search earlier sessions in this project',
    description:
      'Search the transcripts of earlier sessions in this project by keywords. Returns the best matches with short excerpts. Use it to recall earlier work, decisions or errors.',
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 200 }),
      limit: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 10, default: 5 }),
      ),
    }),
    async execute(_id, args, signal, _update, ctx) {
      const matches = await earlierSessions(
        ctx,
        args.query,
        args.limit ?? 5,
        signal,
      );
      const text = matches.length
        ? matches
            .map((match, index) =>
              [
                `${index + 1}. ${match.title} — ${date(match.modified)} — ${match.id}`,
                ...match.snippets.map((snippet) => `   … ${snippet} …`),
              ].join('\n'),
            )
            .join('\n\n')
        : 'No earlier sessions match.';
      return {
        content: [{ type: 'text', text: mask(text) }],
        details: undefined,
      };
    },
  });

  pi.registerCommand('history', {
    description: 'Search earlier sessions: /history <query>',
    async handler(args, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI || !ctx.isIdle()) {
        ctx.ui.notify(
          'Use this command in an idle interactive session.',
          'warning',
        );
        return;
      }
      const query = args.trim();
      if (!query) {
        ctx.ui.notify('Usage: /history <query>', 'warning');
        return;
      }
      const matches = await earlierSessions(ctx, query, 10);
      if (!matches.length) {
        ctx.ui.notify('No earlier sessions match.', 'info');
        return;
      }
      const index = await chooseOptionIndex(
        ctx,
        sanitizeTerminalText(mask(`Sessions matching ${query}`)),
        matches.map((match) =>
          sanitizeTerminalText(
            mask(`${match.title} — ${date(match.modified)}`),
          ),
        ),
      );
      const selected = index === undefined ? undefined : matches[index];
      if (selected) {
        await ctx.switchSession(selected.path);
      }
    },
  });
}
