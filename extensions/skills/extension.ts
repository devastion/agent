import { installWorkspaceTrust } from '@devastion/lib/permissions';
import { openPageBrowser } from '@devastion/lib/ui';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createBrowse } from './browse.ts';
import { createInstaller } from './install.ts';
import { createManager } from './manage.ts';
import { createPages } from './pages.ts';
import { parseSkillCommand, skillCommands } from './command-arguments.ts';

export default function skills(pi: ExtensionAPI): void {
  installWorkspaceTrust(pi);
  const pending = new Set<Promise<void>>();
  const shutdown = new AbortController();
  pi.on('session_shutdown', async () => {
    shutdown.abort();
    await Promise.allSettled(pending);
  });
  pi.registerCommand('skill', {
    description: 'Find, review, and install skills.sh skills for this project',
    getArgumentCompletions(prefix) {
      const matches = skillCommands.filter((command) =>
        command.startsWith(prefix),
      );
      return matches.length
        ? matches.map((command) => ({ value: command, label: command }))
        : null;
    },
    async handler(args, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        ctx.ui.notify('/skill needs the interactive terminal.', 'warning');
        return;
      }
      const { kind, arg } = parseSkillCommand(args);
      const reload = await openPageBrowser(ctx, (browser) => {
        const pages = createPages(ctx, browser);
        const installer = createInstaller(pages, pending, shutdown.signal);
        const { add, search, sourcePrompt } = createBrowse(pages, installer);
        const manage = createManager(pages, installer);
        queueMicrotask(() => {
          if (kind === 'find') {
            search(arg);
          } else if (kind === 'add') {
            if (arg) {
              add(arg);
            } else {
              sourcePrompt();
            }
          } else {
            manage(kind, arg);
          }
        });
        return {
          title: 'Search skills.sh',
          input: {
            placeholder: 'Search by task or skill name',
            value: kind === 'find' ? arg : '',
            submit: search,
          },
          shortcuts: [
            {
              key: 'ctrl+o',
              hint: '^O',
              label: 'Add source',
              run: () => sourcePrompt(),
            },
            {
              key: 'ctrl+g',
              hint: '^G',
              label: 'Manage installed',
              run: () => manage('list', ''),
            },
          ],
        };
      });
      if (reload) {
        if (ctx.isIdle()) {
          await ctx.reload();
        } else {
          ctx.ui.notify('Run /reload when Pi is idle.', 'info');
        }
      }
    },
  });
}
