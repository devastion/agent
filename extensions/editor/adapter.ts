import type { ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import type { KeybindingsManager } from '@earendil-works/pi-tui';
import {
  CURSOR_MARKER,
  matchesKey,
  renderFakeCursor,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';

import { plainText } from './clipboard.ts';
import { splice, startsShellCommand } from './operations.ts';
import type { Prefix } from './shortcuts.ts';
import { Text } from './text.ts';
import type { Span } from './text.ts';

export type Factory = NonNullable<
  ReturnType<ExtensionUIContext['getEditorComponent']>
>;
type Editor = ReturnType<Factory>;
type Binding = Parameters<KeybindingsManager['matches']>[1];

type Host = Editor & {
  handlePaste(text: string): void;
  isInPaste: boolean;
  state: { lines: Array<string>; cursorLine: number; cursorCol: number };
  setCursorCol(col: number): void;
  isShowingAutocomplete(): boolean;
  cancelAutocomplete(): void;
  expandPasteMarkers(text: string): string;
  historyIndex: number;
  navigateHistory(direction: -1 | 1): void;
  submitValue(): void;
  getVisualLayout(width: number): {
    rows: Array<{ logicalLine: number; startCol: number; length: number }>;
  };
  lastWidth: number;
  scrollOffset: number;
  renderedVisibleLineCount: number;
  getPaddingX(): number;
  focused?: boolean;
  renderBottomBorder(width: number, hidden: number): string;
  actionHandlers: Map<Binding, () => void>;
  onPasteImage?(): void;
  onExtensionShortcut?(data: string): boolean;
};

function compatible(editor: Editor): editor is Host {
  return (
    'handlePaste' in editor &&
    typeof editor.handlePaste === 'function' &&
    'isInPaste' in editor &&
    typeof editor.isInPaste === 'boolean' &&
    'state' in editor &&
    typeof editor.state === 'object' &&
    editor.state !== null &&
    'lines' in editor.state &&
    Array.isArray(editor.state.lines) &&
    'cursorLine' in editor.state &&
    typeof editor.state.cursorLine === 'number' &&
    'cursorCol' in editor.state &&
    typeof editor.state.cursorCol === 'number' &&
    'setCursorCol' in editor &&
    typeof editor.setCursorCol === 'function' &&
    'isShowingAutocomplete' in editor &&
    typeof editor.isShowingAutocomplete === 'function' &&
    'cancelAutocomplete' in editor &&
    typeof editor.cancelAutocomplete === 'function' &&
    'expandPasteMarkers' in editor &&
    typeof editor.expandPasteMarkers === 'function' &&
    'historyIndex' in editor &&
    typeof editor.historyIndex === 'number' &&
    'navigateHistory' in editor &&
    typeof editor.navigateHistory === 'function' &&
    'submitValue' in editor &&
    typeof editor.submitValue === 'function' &&
    'getVisualLayout' in editor &&
    typeof editor.getVisualLayout === 'function' &&
    'lastWidth' in editor &&
    typeof editor.lastWidth === 'number' &&
    'scrollOffset' in editor &&
    typeof editor.scrollOffset === 'number' &&
    'renderedVisibleLineCount' in editor &&
    typeof editor.renderedVisibleLineCount === 'number' &&
    'getPaddingX' in editor &&
    typeof editor.getPaddingX === 'function' &&
    'renderBottomBorder' in editor &&
    typeof editor.renderBottomBorder === 'function' &&
    'actionHandlers' in editor &&
    Object.prototype.toString.call(editor.actionHandlers) === '[object Map]'
  );
}

export class PromptEditor {
  mode:
    | 'INSERT'
    | 'NORMAL'
    | 'REPLACE'
    | 'VISUAL'
    | 'V-LINE'
    | 'V-BLOCK'
    | 'SEARCH' = 'INSERT';
  modalInput: (data: string) => boolean = () => false;
  insertInput: (data: string) => void = (data) => this.nativeInput(data);
  leaveInsert: () => void = () => undefined;
  nativeInput: (data: string) => void;
  reset: () => void = () => undefined;
  dispose: () => void = () => undefined;
  highlights: () => Array<Span> = () => [];
  query: () => string | undefined = () => undefined;
  pendingPrefix: () => Prefix | undefined = () => undefined;
  cancelPrefix: () => void = () => undefined;
  showPrefix: (prefix: Prefix) => (() => void) | undefined = () => undefined;
  cancelPicker: () => void = () => undefined;
  closeShortcuts: () => void = () => undefined;
  #internal = false;
  readonly host: Host;
  readonly redraw: () => void;

  constructor(editor: Host, redraw: () => void) {
    this.host = editor;
    this.redraw = redraw;
    this.nativeInput = editor.handleInput.bind(editor);
    const set = editor.setText.bind(editor);
    editor.setText = (text) => {
      if (!this.#internal) {
        this.reset();
      }
      set(text);
    };
    const submit = editor.submitValue.bind(editor);
    editor.submitValue = () => {
      this.reset();
      submit();
    };
  }

  snapshot() {
    const value = this.host.getText();
    return {
      value: this.host.expandPasteMarkers(value),
      offset: this.host.expandPasteMarkers(value.slice(0, this.offset)).length,
    };
  }

  replace(value: string, offset: number) {
    this.#internal = true;
    try {
      this.host.setText(value);
      this.cursor(new Text(this.host.getText()), offset);
    } finally {
      this.#internal = false;
    }
  }

  highlight(
    lines: ReadonlyArray<string>,
    width: number,
    paint: (text: string) => string,
  ) {
    const spans = this.highlights();
    if (!spans.length) {
      return lines;
    }
    const { host } = this;
    const padding = Math.min(
      host.getPaddingX(),
      Math.max(0, Math.floor((width - 1) / 2)),
    );
    const text = new Text(host.getText());
    const layout = host.getVisualLayout(host.lastWidth);
    const rows = layout.rows.slice(
      host.scrollOffset,
      host.scrollOffset + host.renderedVisibleLineCount,
    );
    const offset = this.offset;
    const cursorLine = text.line(offset);
    const cursorCol = offset - text.bounds(cursorLine).start;
    const cursorRow = rows.findLastIndex(
      ({ logicalLine, startCol }) =>
        logicalLine === cursorLine && startCol <= cursorCol,
    );
    return lines.map((row, index) => {
      const visual = rows[index - 1];
      if (!visual) {
        return row;
      }
      const lineStart = text.lines[visual.logicalLine];
      if (lineStart === undefined) {
        return row;
      }
      const start = lineStart + visual.startCol;
      const end = start + visual.length;
      if (!spans.some((span) => span.start < end && span.end > start)) {
        return row;
      }
      let display = ' '.repeat(padding);
      const marker = host.focused ? CURSOR_MARKER : '';
      for (let at = start; at < end; at = text.step(at, 1)) {
        const cell = text.at(at);
        if (at === offset && cursorRow === index - 1) {
          display += marker + renderFakeCursor(cell);
        } else {
          display += spans.some((span) => span.start <= at && span.end > at)
            ? paint(cell)
            : cell;
        }
      }
      if (end === offset && cursorRow === index - 1) {
        display += marker + renderFakeCursor(' ');
      }
      return display + ' '.repeat(Math.max(0, width - visibleWidth(display)));
    });
  }

  get offset() {
    return this.host.state.lines
      .slice(0, this.host.state.cursorLine)
      .reduce((sum, line) => sum + line.length + 1, this.host.state.cursorCol);
  }

  cursor(text: Text, offset: number) {
    const line = text.line(offset);
    this.host.state.cursorLine = line;
    this.host.setCursorCol(offset - text.bounds(line).start);
    this.redraw();
  }
}

export function attach(
  editor: Editor,
  keybindings: KeybindingsManager,
  redraw: () => void,
  interrupt: () => boolean,
  paint: (text: string) => string,
  label: (mode: string, query: string | undefined, hint: string) => string,
  allowPaste: (current: string, result: string) => boolean = (
    current,
    result,
  ) => !startsShellCommand(current, result),
) {
  if (!compatible(editor)) {
    return undefined;
  }
  const prompt = new PromptEditor(editor, redraw);
  function finishInsert() {
    const snapshot = prompt.snapshot();
    const text = new Text(snapshot.value);
    const offset = text.normal(snapshot.offset);
    if (snapshot.value !== editor.getText()) {
      prompt.replace(snapshot.value, offset);
    } else {
      prompt.cursor(text, offset);
    }
    prompt.leaveInsert();
  }

  const paste = editor.handlePaste.bind(editor);
  let completedPastes = 0;
  editor.handlePaste = (text) => {
    completedPastes++;
    if (prompt.mode === 'SEARCH') {
      return;
    }
    const { value, offset } = prompt.snapshot();
    if (allowPaste(value, splice(value, offset, offset, plainText(text)))) {
      paste(text);
    }
    if (prompt.mode !== 'INSERT') {
      finishInsert();
    }
  };
  const render = editor.render.bind(editor);
  let shape: string | undefined;
  let hint = '';
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  let hidePopup: (() => void) | undefined;
  const clearHint = () => {
    hidePopup?.();
    hidePopup = undefined;
    if (hintTimer) {
      clearTimeout(hintTimer);
    }
    hintTimer = undefined;
    hint = '';
  };
  prompt.closeShortcuts = () => {
    clearHint();
    prompt.cancelPicker();
    prompt.cancelPrefix();
  };
  prompt.dispose = () => prompt.reset();
  editor.render = (width) => {
    const next = prompt.mode === 'INSERT' ? '\u001b[6 q' : '\u001b[2 q';
    if (next !== shape) {
      shape = next;
      process.stdout.write(next);
    }
    return prompt.highlight(render(width), width, paint);
  };
  const border = editor.renderBottomBorder.bind(editor);
  editor.renderBottomBorder = (width, hidden) => {
    const line = border(width, hidden);
    const text = ` ${label(prompt.pendingPrefix() === 'Space' ? 'LEADER' : prompt.mode, prompt.query(), hint)} `;

    const cells = visibleWidth(text);
    if (width <= cells) {
      return line;
    }
    return truncateToWidth(line, width - cells, '') + text;
  };

  editor.handleInput = (data) => {
    clearHint();
    if (matchesKey(data, 'ctrl+c') && interrupt()) {
      return;
    }
    if (editor.isInPaste || data.includes('\u001b[200~')) {
      const before = completedPastes;
      prompt.insertInput(data);
      if (
        !editor.isInPaste &&
        prompt.mode !== 'INSERT' &&
        prompt.mode !== 'SEARCH' &&
        completedPastes === before
      ) {
        prompt.leaveInsert();
      }
      return;
    }
    const escape = matchesKey(data, 'escape');
    if (prompt.mode === 'INSERT') {
      if (escape) {
        if (editor.isShowingAutocomplete()) {
          editor.cancelAutocomplete();
          redraw();
          return;
        }
        prompt.mode = 'NORMAL';
        finishInsert();
      } else {
        prompt.insertInput(data);
      }
      return;
    }
    if (prompt.modalInput(data)) {
      const prefix = prompt.pendingPrefix();
      if (prefix === 'Space') {
        redraw();
      }
      if (prompt.mode === 'NORMAL' && prefix) {
        hintTimer = setTimeout(() => {
          if (
            editor.focused !== false &&
            prompt.mode === 'NORMAL' &&
            prompt.pendingPrefix() === prefix
          ) {
            hidePopup = prompt.showPrefix(prefix);
          }
        }, 350);
      }
      return;
    }
    const global =
      escape ||
      keybindings.matches(data, 'tui.input.submit') ||
      keybindings.matches(data, 'app.exit') ||
      [...editor.actionHandlers.keys()].some((action) =>
        keybindings.matches(data, action),
      );
    if (global) {
      prompt.nativeInput(data);
      redraw();
    } else {
      editor.onExtensionShortcut?.(data);
      if (prompt.mode === 'NORMAL') {
        const help: Record<string, string> = {
          d: 'd operator · w word · $ line end',
          r: 'r{char} replace · R replace mode · s/S substitute',
          J: 'Join next line · * # search word · { } paragraphs',
          '[': '[p history · [s stashed draft · [m message · [c code',
          ']': ']p history · ]s stashed draft · ]m message · ]c code',
          ' ': 'Space leader · model, session, draft, tools, palette',
          c: 'c operator · w word · $ line end',
          y: 'y operator · w word · $ line end',
          f: 'f find · F reverse · t till',
          z: 'z scroll controls',
        };
        const value =
          typeof data === 'string' && data.length === 1
            ? help[data]
            : undefined;
        if (value) {
          hintTimer = setTimeout(() => {
            hint = value;
            redraw();
          }, 350);
        }
      }
    }
  };
  return prompt;
}
