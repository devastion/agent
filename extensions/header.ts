import { homedir } from 'node:os';
import { basename, sep } from 'node:path';
import { displayLabel, header } from '@devastion/lib/ui';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function headerExtension(pi: ExtensionAPI): void {
  let redraw: (() => void) | undefined;
  const refresh = () => redraw?.();
  pi.on('model_select', refresh);
  pi.on('thinking_level_select', refresh);
  pi.on('session_info_changed', refresh);
  pi.on('session_shutdown', () => {
    redraw = undefined;
  });

  pi.on('session_start', (_event, ctx) => {
    if (
      ctx.mode !== 'tui' ||
      !ctx.hasUI ||
      pi.getSettings().quietStartup === true
    ) {
      return;
    }

    const cwd = ctx.sessionManager.getCwd();
    const home = homedir();
    const folder = displayLabel(basename(cwd) || cwd) || 'workspace';
    const workspace =
      displayLabel(
        cwd === home || cwd.startsWith(home + sep)
          ? `~${cwd.slice(home.length)}`
          : cwd,
      ) || folder;
    const messages = ctx.sessionManager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === 'message' &&
          (entry.message.role === 'user' || entry.message.role === 'assistant'),
      );
    const tools = pi.getActiveTools().length;

    ctx.ui.setHeader((tui, theme) => {
      const requestRender = () => tui.requestRender();
      redraw = requestRender;
      return {
        ...header(theme, () => ({
          folder,
          workspace,
          model: ctx.model,
          thinking: ctx.model?.reasoning ? (ctx.thinkingLevel ?? '') : '',
          tools,
          skills: pi.getCommands().filter(({ source }) => source === 'skill')
            .length,
          session: pi.getSessionName() ?? '',
          messages: messages.length,
          last: messages.at(-1)?.timestamp,
        })),
        dispose() {
          if (redraw === requestRender) {
            redraw = undefined;
          }
        },
      };
    });
  });
}
