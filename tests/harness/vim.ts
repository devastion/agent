import {
  CustomEditor,
  getSelectListTheme,
  initTheme,
} from '@earendil-works/pi-coding-agent';
import type { KeybindingsManager as AppKeybindings } from '@earendil-works/pi-coding-agent';
import {
  KeybindingsManager,
  TUI_KEYBINDINGS,
  TuiMainScreen,
} from '@earendil-works/pi-tui';

import { attach } from '../../extensions/editor/adapter.ts';
import type { Clipboard } from '../../extensions/editor/clipboard.ts';
import { Registers } from '../../extensions/editor/keys.ts';
import type { Register } from '../../extensions/editor/keys.ts';
import { connectPrompt } from '../../extensions/editor/prompt.ts';
import { formatState, parseState, terminalKeys } from './notation.ts';

initTheme('dark', false);

export interface VimOptions {
  history?: ReadonlyArray<string>;

  clipboard?: string | false;
}

export interface VimRun {
  state: string;

  clipboard: string | undefined;

  reader: Array<string>;

  actions: Array<string>;
  warnings: Array<string>;
}

export const terminal = {
  start() {},
  stop() {},
  async drainInput() {},
  write() {},
  columns: 80,
  rows: 24,
  kittyProtocolActive: false,
  moveBy() {},
  hideCursor() {},
  showCursor() {},
  clearLine() {},
  clearFromCursor() {},
  clearScreen() {},
  setTitle() {},
  setProgress() {},
  setProgramStatus() {},
};

const registerText = ({ parts, shape }: Register) =>
  parts.join('\n') + (shape === 'line' ? '\n' : '');

const settled = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

export async function vim(
  state: string,
  keys: string,
  options: VimOptions = {},
): Promise<VimRun> {
  const tui = new TuiMainScreen(terminal);
  tui.requestRender = () => undefined;
  const keybindings = new KeybindingsManager(TUI_KEYBINDINGS);
  const editor = new CustomEditor(
    tui,
    { borderColor: (text) => text, selectList: getSelectListTheme() },

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    keybindings as AppKeybindings,
  );
  const prompt = attach(
    editor,
    keybindings,
    () => undefined,
    () => false,
    (text) => text,
    (mode) => mode,
    () => undefined,
  );
  if (!prompt) {
    throw new Error(
      'The Vim adapter rejected the editor: see compatible() in extensions/editor/adapter.ts',
    );
  }
  let held: Register | undefined =
    typeof options.clipboard === 'string'
      ? { shape: 'char', parts: [options.clipboard] }
      : undefined;
  const clipboard: Clipboard = {
    async read() {
      return options.clipboard === false ? undefined : held;
    },
    async write(register) {
      if (options.clipboard === false) {
        return false;
      }
      held = register;
      return true;
    },
  };
  const run: VimRun = {
    state: '',
    clipboard: undefined,
    reader: [],
    actions: [],
    warnings: [],
  };
  connectPrompt(
    prompt,
    new Registers(),
    clipboard,
    (shortcut, count = 1) => run.reader.push(`${shortcut}:${count}`),
    (message) => run.warnings.push(message),
    (action) => run.actions.push(action),
  );
  for (const entry of options.history ?? []) {
    editor.addToHistory(entry);
  }
  const { text, offset } = parseState(state);
  prompt.mode = 'NORMAL';
  prompt.replace(text, offset);
  for (const key of terminalKeys(keys)) {
    editor.handleInput(key);
    await settled();
  }
  run.state =
    formatState(editor.getText(), prompt.offset) +
    (prompt.mode === 'NORMAL' ? '' : ` [${prompt.mode}]`);
  run.clipboard = held && registerText(held);
  return run;
}
