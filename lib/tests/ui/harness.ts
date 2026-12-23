import { Theme } from '@earendil-works/pi-coding-agent';
import type { ThemeBg, ThemeColor } from '@earendil-works/pi-coding-agent';
import {
  isFocusable,
  KeybindingsManager,
  setKeybindings,
  stripTerminalSequences,
  TUI_KEYBINDINGS,
  TuiMainScreen,
  visibleWidth,
} from '@earendil-works/pi-tui';
import type { Terminal } from '@earendil-works/pi-tui';

import type { OverlayHost, OverlayView } from '@devastion/lib/ui';
import type { Sample, SampleEnv } from './gallery.ts';

export const glyphSets = ['nerd', 'unicode', 'ascii'] as const;

const foreground = {
  accent: 141,
  border: 245,
  borderAccent: 141,
  borderMuted: 240,
  success: 114,
  error: 203,
  warning: 221,
  muted: 245,
  dim: 240,
  text: 252,
  thinkingText: 245,
  scrollbarTrack: 240,
  scrollbarThumb: 245,
  searchMatchText: 16,
  userMessageText: 252,
  customMessageText: 252,
  customMessageLabel: 141,
  toolTitle: 252,
  toolOutput: 245,
  mdHeading: 141,
  mdLink: 75,
  mdLinkUrl: 245,
  mdCode: 114,
  mdCodeBlock: 114,
  mdCodeBlockBorder: 240,
  mdQuote: 245,
  mdQuoteBorder: 240,
  mdHr: 240,
  mdListBullet: 141,
  toolDiffAdded: 114,
  toolDiffRemoved: 203,
  toolDiffContext: 245,
  syntaxComment: 245,
  syntaxKeyword: 141,
  syntaxFunction: 75,
  syntaxVariable: 252,
  syntaxString: 114,
  syntaxNumber: 221,
  syntaxType: 75,
  syntaxOperator: 252,
  syntaxPunctuation: 245,
  thinkingOff: 240,
  thinkingMinimal: 245,
  thinkingLow: 75,
  thinkingMedium: 114,
  thinkingHigh: 221,
  thinkingXhigh: 203,
  thinkingMax: 203,
  bashMode: 221,
} satisfies Record<ThemeColor, number>;

const background = {
  selectedBg: 236,
  searchMatchBg: 58,
  userMessageBg: 235,
  customMessageBg: 235,
  toolPendingBg: 235,
  toolSuccessBg: 235,
  toolErrorBg: 52,
} satisfies Record<ThemeBg, number>;

export const theme = new Theme(foreground, background, '256color', {
  name: 'harness',
});

// The CLI registers its own bindings on top of the pi-tui defaults.
export const keys = new KeybindingsManager({
  ...TUI_KEYBINDINGS,
  'app.interrupt': { defaultKeys: 'escape' },
});
setKeybindings(keys);

class StubTerminal implements Terminal {
  private readonly height: number;

  constructor(height: number) {
    this.height = height;
  }

  start() {}
  stop() {}
  async drainInput() {}
  write() {}
  get columns() {
    return 80;
  }
  get rows() {
    return this.height;
  }
  get kittyProtocolActive() {
    return false;
  }
  moveBy() {}
  hideCursor() {}
  showCursor() {}
  clearLine() {}
  clearFromCursor() {}
  clearScreen() {}
  setTitle() {}
  setProgress() {}
  setProgramStatus() {}
}

export const title = ({ name, state }: Sample) => `${name} / ${state}`;

export function createTui(rows: number) {
  const tui = new TuiMainScreen(new StubTerminal(rows));
  tui.requestRender = () => undefined;
  return tui;
}

/** Opens overlays without a terminal. `view` is the one on screen. */
export function createOverlay(rows: number) {
  const tui = createTui(rows);
  let redraws = 0;
  tui.requestRender = () => {
    redraws++;
  };
  let current: OverlayView | undefined;
  const custom: OverlayHost['ui']['custom'] = (factory) =>
    new Promise((resolve, reject) => {
      let closed = false;
      void Promise.resolve(
        factory(tui, theme, keys, (value) => {
          if (closed) {
            return;
          }
          closed = true;
          const view = current;
          current = undefined;
          resolve(value);
          view?.dispose?.();
        }),
      ).then((view) => {
        if (closed) {
          return;
        }
        current = view;
        if (isFocusable(view)) {
          view.focused = true;
        }
      }, reject);
    });
  return {
    custom,
    get redraws() {
      return redraws;
    },
    get view() {
      return current;
    },
  };
}

export function build(sample: Sample, rows = 24) {
  let closed = false;
  const env: SampleEnv = {
    theme,
    keys,
    tui: createTui(rows),
    rows: () => rows,
    redraw() {},
    done() {
      closed = true;
    },
  };
  const component = sample.build(env);
  return { component, closed: () => closed };
}

export function plain(lines: ReadonlyArray<string>) {
  return lines.map((line) => stripTerminalSequences(line).trimEnd());
}

const isControl = (code: number) => code < 0x20 || code === 0x7f;

export function problems(lines: ReadonlyArray<string>, width: number) {
  const found: Array<string> = [];
  for (const [index, line] of lines.entries()) {
    const cells = visibleWidth(line);
    if (cells > width) {
      found.push(`line ${index + 1} is ${cells} cells wide in ${width}`);
    }
    const text = stripTerminalSequences(line);
    if (text.split('').some((char) => isControl(char.charCodeAt(0)))) {
      found.push(`line ${index + 1} holds a control character`);
    }
  }
  return found;
}
