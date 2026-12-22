import { VERSION } from '@earendil-works/pi-coding-agent';
import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { getKeybindings, visibleWidth } from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import { displayLabel, modelLabel } from './display-label.ts';
import { frame, innerWidth } from './frame.ts';
import { center, columns, fit, joinFitting, pad } from './layout.ts';
import { gradient, styles } from './style.ts';
import { breakpoints, glyphs } from './tokens.ts';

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

export interface HeaderState {
  folder: string;
  workspace: string;
  model: ExtensionContext['model'];
  thinking: string;
  tools: number;
  skills: number;
  /** Name of the session, if it has one. */
  session: string;
  messages: number;
  /** When the last message was sent. */
  last: string | undefined;
}

/** Draws the start screen. */
export function header(theme: Theme, read: () => HeaderState): Component {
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
      if (width < breakpoints.framed) {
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
              innerWidth(size),
              dot,
            ),
          );
        }
        rows.push(...frame(theme, size, summary, { align: 'center' }));
      } else {
        const hint = (key: string, label: string) =>
          s.accent(pad(key, 10)) +
          s.meta(fit(label, innerWidth(cardWidth) - 10));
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
