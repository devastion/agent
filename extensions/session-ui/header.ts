import { homedir } from 'node:os';
import { basename, sep } from 'node:path';
import {
  center,
  columns,
  displayLabel,
  fit,
  frame,
  frameInnerWidth,
  glyphs,
  gradient,
  joinFitting,
  modelLabel,
  pad,
  styles,
  widthBreakpoints,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { VERSION } from '@earendil-works/pi-coding-agent';
import { getKeybindings, visibleWidth } from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';

const wordmark = [
  '████  █████ ██ ██ █████ █████ █████ █████ █████ ██  ██',
  '██ ██ ███   ██ ██ ██ ██ ███     ██    ██  ██ ██ ███ ██',
  '██ ██ ██    ██ ██ █████   ███   ██    ██  ██ ██ ██ ███',
  '████  █████  ███  ██ ██ █████   ██  █████ █████ ██  ██',
];

const cardWidth = 27;

function lastActive(timestamp: string): string {
  const minutes = Math.floor((Date.now() - Date.parse(timestamp)) / 60_000);
  if (!Number.isFinite(minutes)) {
    return '';
  }
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  if (minutes < 1440) {
    return `${Math.floor(minutes / 60)}h ago`;
  }
  return `${Math.floor(minutes / 1440)}d ago`;
}

interface HeaderState {
  folder: string;
  workspace: string;
  model: ExtensionContext['model'];
  thinking: string;
  tools: number;
  skills: number;

  session: string;
  messages: number;

  last: string | undefined;
}

function header(theme: Theme, read: () => HeaderState): Component {
  let logo: { block: string; width: number; rows: Array<string> } | undefined;
  return {
    render(width) {
      if (width <= 0) {
        return [];
      }
      const state = read();
      const { folder, workspace, model, tools, skills, messages, last } = state;
      const g = glyphs();
      const s = styles(theme);
      const dot = s.chrome(` ${g.dot} `);
      const brand = s.title('devastion');
      const id = modelLabel(model);
      if (width < widthBreakpoints.framed) {
        const details = joinFitting(
          [{ text: s.accent(folder), priority: 1 }, { text: id }],
          width,
          dot,
        );
        return [center(brand, width), center(details, width)];
      }

      if (logo?.block !== g.block) {
        const lines = wordmark.map((line) => line.replaceAll('█', g.block));
        logo = {
          block: g.block,
          width: Math.max(...lines.map(visibleWidth)),
          rows: lines.map((line) => gradient(theme, line)),
        };
      }
      const logoWidth = logo.width;
      const rows = width >= logoWidth ? [...logo.rows, ''] : [brand];
      const modelName = modelLabel(model, true);
      const thinking = displayLabel(state.thinking);
      rows.push(
        joinFitting(
          [
            {
              text: s.strong(workspace),
              compact: s.strong(folder),
              priority: 1,
            },
            { text: s.meta(`Pi ${VERSION}`) },
          ],
          width,
          dot,
        ),
        joinFitting(
          [
            { text: modelName, compact: id, priority: 2 },
            { text: thinking ? s.meta(thinking) : '', priority: 1 },
            { text: s.meta(`${tools} tools`) },
            { text: s.meta(`${skills} skills`) },
          ],
          width,
          dot,
        ),
      );

      const session = displayLabel(state.session);
      rows.push('');
      if (last || session) {
        const size = Math.min(width, logoWidth);
        const summary = [
          s.title(g.icon.session + (session || 'Resumed session')),
        ];
        if (last) {
          const activity = lastActive(last);
          summary.push(
            joinFitting(
              [
                {
                  text: s.meta(
                    `${messages} message${messages === 1 ? '' : 's'}`,
                  ),
                  priority: 1,
                },
                {
                  text: activity ? s.meta(`last active ${activity}`) : '',
                  compact: s.meta(activity),
                },
              ],
              frameInnerWidth(size),
              dot,
            ),
          );
        }
        rows.push(...frame(theme, size, summary, { align: 'center' }));
      } else {
        const hint = (key: string, label: string) =>
          s.accent(pad(key, 10)) +
          s.meta(fit(label, frameInnerWidth(cardWidth) - 10));
        const commands = frame(
          theme,
          cardWidth,
          [
            hint('/resume', 'Open session'),
            hint('/model', 'Switch model'),
            hint('/tree', 'Session tree'),
            hint('/settings', 'Settings'),
            hint('/hotkeys', 'Keyboard help'),
          ],
          { title: 'Commands' },
        );
        if (width >= cardWidth * 2 + 2) {
          const keys = getKeybindings();
          const interrupt = keys.getKeys('app.interrupt')[0];
          const expand = keys.getKeys('app.tools.expand')[0];
          const shortcuts = frame(
            theme,
            cardWidth,
            [
              hint('@', 'Attach file'),
              hint('!', 'Run shell'),
              hint('/', 'Commands'),
              expand ? hint(expand, 'Toggle tools') : '',
              interrupt ? hint(interrupt, 'Interrupt') : '',
            ],
            { title: 'Shortcuts' },
          );
          rows.push(
            ...columns(
              [
                { lines: commands, width: cardWidth },
                { lines: shortcuts, width: cardWidth },
              ],
              '  ',
            ),
          );
        } else {
          rows.push(...commands, s.meta(`@ files ${g.dot} / commands`));
        }
      }
      return rows.map((row) => center(row, width));
    },
    invalidate() {
      logo = undefined;
    },
  };
}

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
