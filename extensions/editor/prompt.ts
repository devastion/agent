import {
  decodePrintableKey,
  matchesKey,
  parseKey,
} from '@earendil-works/pi-tui';

import type { PromptEditor } from './adapter.ts';
import type { Clipboard } from './clipboard.ts';
import { startsShellCommand } from './operations.ts';
import { Keys } from './keys.ts';
import type { Command, Register, Registers } from './keys.ts';
import {
  registerValue,
  splice,
  insertRegister,
  operationRange,
  scaledSelection,
  putLimit,
} from './operations.ts';
import type { Snapshot } from './operations.ts';
import { search, Text } from './text.ts';
import type { Shape, Span } from './text.ts';
type Repeat = (text: Text, offset: number) => void | boolean | Promise<boolean>;
const visuals: Partial<Record<PromptEditor['mode'], Shape>> = {
  VISUAL: 'char',
  'V-LINE': 'line',
  'V-BLOCK': 'block',
};
const visualKeys = new Map<string, PromptEditor['mode']>([
  ['v', 'VISUAL'],
  ['V', 'V-LINE'],
  ['ctrl+v', 'V-BLOCK'],
]);
const arithmetic = (length: number, position: number) =>
  Math.min(length, Math.max(0, position));

export function printable(data: string) {
  return (
    decodePrintableKey(data) ??
    (/[^\p{Cc}]/u.test(data) && !/\p{Cc}/u.test(data) ? data : undefined)
  );
}

export function modalKey(data: string) {
  const key = printable(data) ?? parseKey(data) ?? '';
  if (key === 'left' || key === 'right' || key === 'up' || key === 'down') {
    return { left: 'h', right: 'l', up: 'k', down: 'j' }[key];
  }
  return key;
}

export type ReaderShortcut =
  | 'gr'
  | 'ga'
  | 'gt'
  | 'gc'
  | 'gp'
  | '[m'
  | ']m'
  | '[t'
  | ']t'
  | '[c'
  | ']c'
  | '[e'
  | ']e'
  | 'gm'
  | 'gM'
  | 'ge'
  | 'gy'
  | 'g/';

export function connectPrompt(
  prompt: PromptEditor,
  registers: Registers,
  clipboard: Clipboard,
  openReader: (shortcut: ReaderShortcut, count?: number) => void,
  warn: (message: string) => void,
  leaderAction: (action: string) => void = () => undefined,
) {
  const keys = new Keys();
  const undo: Array<Snapshot> = [];
  const redo: Array<Snapshot> = [];
  let anchor = 0;
  let inputVersion = 0;
  let insert:
    | {
        before: Snapshot;
        apply?: (
          text: Text,
          offset: number,
          entered: string,
        ) => void | Promise<boolean>;
        entry: Snapshot;
        blockRows?: number;
      }
    | undefined;
  let repeat: Repeat | undefined;
  let lastFind: Command | undefined;
  let query: { value: string; from: number; direction: 1 | -1 } | undefined;
  let previousSearch: { value: string; direction: 1 | -1 } | undefined;
  let replacing: Snapshot | undefined;
  let leaderPending = false;
  let lastVisual: { anchor: number; offset: number; shape: Shape } | undefined;
  let lastInsertOffset = 0;
  const shape = () => visuals[prompt.mode];
  const current = () => new Text(prompt.host.getText());
  const unchanged = (version: number, value: string, offset: number) =>
    version === inputVersion &&
    value === prompt.host.getText() &&
    offset === prompt.offset;
  const cursor = (text: Text, at: number) =>
    prompt.cursor(text, text.normal(arithmetic(text.value.length, at)));

  function remember(before: Snapshot, after: string) {
    if (before.value !== after) {
      undo.push(before);
      if (undo.length > 200) {
        undo.shift();
      }
      redo.length = 0;
    }
  }

  function apply(before: Snapshot, after: Snapshot) {
    if (before.value !== after.value) {
      remember(before, after.value);
      const text = new Text(after.value);
      prompt.replace(after.value, text.normal(after.offset));
    }
  }

  const warnPutLimit = () => warn('Vim put would make the draft too large.');

  function put(value: Register, before: boolean, count = 1, prepare = false) {
    const paste = (text: Text, offset: number) => {
      const next = insertRegister(text, offset, value, before, count);
      if (!next) {
        warnPutLimit();
        return false;
      }
      if (!prepare && startsShellCommand(text.value, next.value)) {
        warn('Use the explicit shell preparation action or copy the text.');
        return false;
      }
      apply({ value: text.value, offset }, next);
      return true;
    };
    const { value: draft, offset } = prompt.snapshot();
    if (Buffer.byteLength(draft) > putLimit) {
      warnPutLimit();
    } else if (paste(new Text(draft), offset)) {
      repeat = prepare ? undefined : paste;
    }
  }

  function begin(
    after: Snapshot,
    before: Snapshot,
    replay?: NonNullable<typeof insert>['apply'],
    blockRows?: number,
  ) {
    insert = {
      before,
      entry: after,
      ...(replay ? { apply: replay } : null),
      ...(blockRows ? { blockRows } : null),
    };
    prompt.mode = 'INSERT';
    if (after.value === before.value) {
      prompt.cursor(new Text(after.value), after.offset);
    } else {
      prompt.replace(after.value, after.offset);
    }
  }

  prompt.reset = () => {
    inputVersion++;
    undo.length = redo.length = 0;
    insert = undefined;
    repeat = undefined;
    lastVisual = undefined;
    lastFind = undefined;
    previousSearch = undefined;
    lastInsertOffset = 0;
    query = undefined;
    replacing = undefined;
    leaderPending = false;
    keys.reset();
    prompt.mode = 'INSERT';
  };
  prompt.insertInput = (data) => {
    insert ??= { before: prompt.snapshot(), entry: prompt.snapshot() };
    const history = prompt.host.historyIndex;
    prompt.nativeInput(data);
    if (
      history !== prompt.host.historyIndex &&
      (history === -1 ||
        prompt.host.historyIndex !== -1 ||
        matchesKey(data, 'down') ||
        matchesKey(data, 'ctrl+n'))
    ) {
      prompt.reset();
    }
  };
  prompt.leaveInsert = () => {
    lastInsertOffset = prompt.offset;
    if (!insert) {
      return;
    }
    const transaction = insert;
    insert = undefined;
    let after = prompt.snapshot().value;
    const { entry } = transaction;
    const suffix = entry.value.slice(entry.offset);
    if (after === transaction.before.value) {
      return;
    }
    if (
      after.startsWith(entry.value.slice(0, entry.offset)) &&
      after.endsWith(suffix)
    ) {
      const entered = after.slice(entry.offset, after.length - suffix.length);
      if (transaction.blockRows && entered && !entered.includes('\n')) {
        const block = insertRegister(
          new Text(entry.value),
          entry.offset,
          {
            shape: 'block',
            parts: Array.from({ length: transaction.blockRows }, () => entered),
          },
          true,
          1,
        );
        if (!block) {
          warnPutLimit();
          prompt.replace(transaction.before.value, transaction.before.offset);
          return;
        }
        after = block.value;
        prompt.replace(after, prompt.offset);
      }
      repeat = transaction.apply
        ? (text, offset) => transaction.apply?.(text, offset, entered)
        : (text, offset) =>
            apply(
              { value: text.value, offset },
              {
                value: splice(text.value, offset, offset, entered),
                offset: offset + entered.length,
              },
            );
    } else {
      repeat = undefined;
    }
    remember(transaction.before, after);
  };

  function operation(
    text: Text,
    at: number,
    command: Command,
    selected?: { spans: Array<Span>; shape: Shape },
    entered?: string,
  ) {
    const result = selected ?? operationRange(text, at, command);
    const first = result?.spans[0];
    if (!result || !first) {
      return undefined;
    }
    const { spans, shape: kind } = result;
    if (selected) {
      lastVisual = { anchor, offset: at, shape: kind };
    }
    const rerange = selected ? scaledSelection(text, spans, kind) : undefined;
    const valueToYank = registerValue(text, spans, kind);
    const finish = () => {
      prompt.mode = 'NORMAL';
      prompt.redraw();
      if (command.operator === 'gu' || command.operator === 'gU') {
        let value = text.value;
        for (const span of spans.toReversed()) {
          const selected = text.value.slice(span.start, span.end);
          const converted =
            command.operator === 'gu'
              ? selected.toLowerCase()
              : selected.toUpperCase();
          value = splice(value, span.start, span.end, converted);
        }
        apply(
          { value: text.value, offset: at },
          { value, offset: first.start },
        );
        return;
      }
      if (
        command.operator === '>' ||
        command.operator === '<' ||
        command.operator === '='
      ) {
        const firstLine = text.line(first.start);
        const last = spans.at(-1);
        const lastLine = last?.lastLine ?? text.line(last?.end ?? first.end);
        let value = text.value;
        for (let line = lastLine; line >= firstLine; line--) {
          const bounds = text.bounds(line);
          const content = text.value.slice(bounds.start, bounds.end);
          const previous =
            line > 0
              ? text.value.slice(
                  text.bounds(line - 1).start,
                  text.bounds(line - 1).end,
                )
              : '';
          const previousIndent = previous.match(/^ */u)?.[0].length ?? 0;
          const next =
            command.operator === '>'
              ? `  ${content}`
              : command.operator === '<'
                ? content.replace(/^ {1,2}/u, '')
                : `${' '.repeat(previousIndent)}${content.trimStart()}`;
          value = splice(value, bounds.start, bounds.end, next);
        }
        apply(
          { value: text.value, offset: at },
          { value, offset: first.start },
        );
        return;
      }
      if (command.operator === 'y') {
        cursor(text, first.start);
        return;
      }
      let value = text.value;
      let offset = first.start;
      for (const span of spans.toReversed()) {
        const lineEnd = span.lastLine === text.lines.length - 1;
        const start =
          lineEnd && command.operator !== 'c' && span.start > 0
            ? span.start - 1
            : span.start;
        const replacement =
          kind === 'line' && command.operator === 'c' && !lineEnd ? '\n' : '';
        offset = start;
        value = splice(value, start, span.end, replacement);
      }
      const before = { value: text.value, offset: at };
      if (command.operator === 'c' && entered === undefined) {
        begin(
          { value, offset },
          before,
          (next, position, input) =>
            operation(
              next,
              position,
              command,
              rerange?.(next, position),
              input,
            ),
          kind === 'block' ? spans.length : undefined,
        );
      } else {
        const content = entered ?? '';
        if (kind === 'block' && content && !content.includes('\n')) {
          const block = insertRegister(
            new Text(value),
            offset,
            {
              shape: 'block',
              parts: Array.from({ length: spans.length }, () => content),
            },
            true,
            1,
          );
          if (!block) {
            warnPutLimit();
            return;
          }
          value = block.value;
        } else {
          value = splice(value, offset, offset, content);
        }
        apply(before, {
          value,
          offset:
            offset + Math.max(0, new Text(content).step(content.length, -1)),
        });
        if (entered === undefined) {
          repeat = (next, position) =>
            operation(next, position, command, rerange?.(next, position));
        }
      }
    };
    const shouldRegister =
      command.operator === 'd' ||
      command.operator === 'c' ||
      command.operator === 'y';
    if (shouldRegister && command.register === '+') {
      const version = inputVersion;
      return clipboard.write(valueToYank).then((written) => {
        if (!written || !unchanged(version, text.value, at)) {
          return false;
        }
        finish();
        return true;
      });
    }
    if (shouldRegister) {
      registers.write(valueToYank, command.register);
    }
    finish();
    return undefined;
  }

  prompt.highlights = () => {
    const visual = shape();
    return visual ? current().selection(anchor, prompt.offset, visual) : [];
  };
  prompt.pendingShortcut = () => keys.shortcut || leaderPending;
  prompt.pendingLeader = () => leaderPending;
  prompt.query = () =>
    query ? (query.direction === 1 ? '/' : '?') + query.value : undefined;

  function handleSearch(data: string, text: Text) {
    if (!query) {
      return false;
    }
    if (matchesKey(data, 'escape')) {
      cursor(text, query.from);
      query = undefined;
    } else if (matchesKey(data, 'enter')) {
      if (query.value) {
        previousSearch = { value: query.value, direction: query.direction };
      }
      query = undefined;
    } else {
      const typed = printable(data);
      if (matchesKey(data, 'backspace')) {
        query.value = query.value.slice(
          0,
          new Text(query.value).step(query.value.length, -1),
        );
      } else if (typed) {
        query.value += typed;
      }
      cursor(
        text,
        search(text, query.value, query.from, query.direction) ?? query.from,
      );
    }
    if (!query) {
      prompt.mode = 'NORMAL';
    }
    prompt.redraw();
    return true;
  }

  function enter(text: Text, at: number, key: string, repeated?: string) {
    const line = text.line(at);
    const bounds = text.bounds(line);
    let value = text.value;
    let offset = at;
    if (key === 'a') {
      offset = Math.min(bounds.end, text.step(at, 1));
    } else if (key === 'I') {
      offset = text.first(line);
    } else if (key === 'A') {
      offset = bounds.end;
    } else if (key === 'o' || key === 'O') {
      const start = key === 'o' ? bounds.end : bounds.start;
      value = splice(value, start, start, '\n');
      offset = start + Number(key === 'o');
    }
    const before = { value: text.value, offset: at };
    if (repeated === undefined) {
      begin({ value, offset }, before, (next, position, input) =>
        enter(next, position, key, input),
      );
    } else {
      apply(before, {
        value: splice(value, offset, offset, repeated),
        offset: offset + new Text(repeated).step(repeated.length, -1),
      });
    }
  }

  prompt.modalInput = (data) => {
    const version = ++inputVersion;
    const text = current();
    const at = prompt.offset;
    const visual = shape();
    const key = modalKey(data);
    if (handleSearch(data, text)) {
      return true;
    }
    if (replacing) {
      if (matchesKey(data, 'escape')) {
        if (at !== replacing.offset) {
          cursor(text, text.step(at, -1));
        }
        remember(replacing, text.value);
        if (replacing.value !== text.value) {
          repeat = undefined;
        }
        replacing = undefined;
        prompt.mode = 'NORMAL';
        prompt.redraw();
      } else {
        const character = printable(data);
        if (character) {
          const end = Math.min(
            text.bounds(text.line(at)).end,
            text.step(at, new Text(character).cells.length),
          );
          prompt.replace(
            splice(text.value, at, end, character),
            at + character.length,
          );
        }
      }
      return true;
    }
    if (
      matchesKey(data, 'escape') &&
      (keys.pending || visual || leaderPending)
    ) {
      if (visual) {
        lastVisual = { anchor, offset: at, shape: visual };
      }
      leaderPending = false;
      keys.reset();
      prompt.mode = 'NORMAL';
      prompt.redraw();
      return true;
    }
    if (
      !leaderPending &&
      !visual &&
      !keys.pending &&
      matchesKey(data, 'space')
    ) {
      leaderPending = true;
      return true;
    }
    if (leaderPending) {
      leaderPending = false;
      prompt.redraw();
      const actions: Record<string, string> = {
        ' ': 'palette',
        space: 'palette',
        '/': 'transcriptSearch',
        m: 'app.model.select',
        t: 'app.thinking.cycle',
        n: 'app.session.new',
        r: 'app.session.resume',
        b: 'app.session.tree',
        c: 'compact',
        u: 'usage',
        y: 'yank',
        d: 'clear',
        s: 'stash',
        S: 'stashBrowse',
        e: 'app.editor.external',

        a: 'app.clipboard.pasteImage',
        f: 'file',
        p: 'putCode',
        v: 'clipboard',
        q: 'queue',
        h: 'history',
        '?': 'help',
      };
      const action = actions[key];
      if (action === 'clear') {
        apply({ value: text.value, offset: at }, { value: '', offset: 0 });
      } else if (action === 'file') {
        const before = { value: text.value, offset: at };
        begin(
          { value: splice(text.value, at, at, '@'), offset: at + 1 },
          before,
        );
      } else if (action === 'clipboard') {
        void clipboard.read().then((value) => {
          if (
            value &&
            prompt.mode === 'NORMAL' &&
            unchanged(version, text.value, at)
          ) {
            put(
              {
                shape: 'char',
                parts: ['```\n' + value.parts.join('\n') + '\n```'],
              },
              false,
            );
          }
        });
      } else if (action) {
        leaderAction(action);
      }
      return true;
    }
    if (
      !key ||
      (key.length > 1 &&
        !printable(data) &&
        key !== 'ctrl+r' &&
        key !== 'ctrl+v' &&
        key !== 'ctrl+e' &&
        key !== 'ctrl+y' &&
        key !== 'ctrl+d' &&
        key !== 'ctrl+u' &&
        key !== 'ctrl+f' &&
        key !== 'ctrl+b')
    ) {
      return false;
    }
    const command = keys.feed(key, Boolean(visual));
    if (!command) {
      return true;
    }
    const action = command.key;
    const mode = visualKeys.get(action);
    if (
      !visual &&
      [
        'zt',
        'zb',
        'zz',
        'ctrl+e',
        'ctrl+y',
        'ctrl+d',
        'ctrl+u',
        'ctrl+f',
        'ctrl+b',
      ].includes(action)
    ) {
      leaderAction(`scroll:${action}`);
      return true;
    }
    if (!visual && (action === '[s' || action === ']s')) {
      leaderAction(action);
      return true;
    }
    if (
      !visual &&
      (action === '[m' ||
        action === ']m' ||
        action === '[t' ||
        action === ']t' ||
        action === '[c' ||
        action === ']c' ||
        action === '[e' ||
        action === ']e' ||
        action === 'gm' ||
        action === 'gM' ||
        action === 'ge' ||
        action === 'gy' ||
        action === 'g/')
    ) {
      openReader(action, command.count);
      return true;
    }
    if (
      !visual &&
      !command.operator &&
      (((action === 'j' || action === 'k') && printable(data) === action) ||
        action === '[p' ||
        action === ']p')
    ) {
      const { host } = prompt;
      host.cancelAutocomplete();
      const start = host.historyIndex;
      for (let i = 0; i < command.count; i++) {
        const before = host.historyIndex;
        host.navigateHistory(action === 'k' || action === '[p' ? -1 : 1);
        if (host.historyIndex === before) {
          break;
        }
      }
      if (host.historyIndex !== start) {
        prompt.reset();
        prompt.mode = 'NORMAL';
        cursor(current(), prompt.offset);
      }
      return true;
    }
    if (!visual && action === 'R') {
      replacing = { value: text.value, offset: at };
      prompt.mode = 'REPLACE';
      prompt.redraw();
      return true;
    }
    if (!visual && action === 'r' && command.argument) {
      const { end: lineEnd } = text.bounds(text.line(at));
      if (command.count <= text.cell(lineEnd) - text.cell(at)) {
        const end = text.step(at, command.count);
        apply(
          { value: text.value, offset: at },
          {
            value: splice(
              text.value,
              at,
              end,
              command.argument.repeat(command.count),
            ),
            offset: at,
          },
        );
      }
      return true;
    }
    if (!visual && action === 's') {
      void operation(text, at, { ...command, operator: 'c', key: 'l' });
      return true;
    }
    if (!visual && action === 'S') {
      void operation(text, at, { ...command, operator: 'c', key: '$' });
      return true;
    }
    if (!visual && action === 'X') {
      void operation(text, at, { ...command, operator: 'd', key: 'h' });
      return true;
    }
    if (!visual && (action === 'J' || action === 'gJ')) {
      const line = text.line(at);
      const next = text.lines[line + 1];
      if (next !== undefined) {
        const end = text.bounds(line).end;
        const nextEnd = text.bounds(line + 1).end;
        const right = text.value.slice(next, nextEnd).trimStart();
        const left = text.value.slice(text.bounds(line).start, end).trimEnd();
        apply(
          { value: text.value, offset: at },
          {
            value: splice(
              text.value,
              text.bounds(line).start,
              nextEnd,
              action === 'gJ' ? `${left}${right}` : `${left} ${right}`,
            ),
            offset: end,
          },
        );
      }
      return true;
    }
    if (command.operator) {
      void operation(text, at, command);
    } else if (mode) {
      if (!visual) {
        anchor = at;
      }
      if (visual && prompt.mode === mode) {
        lastVisual = { anchor, offset: at, shape: visual };
      }
      prompt.mode = prompt.mode === mode ? 'NORMAL' : mode;
      prompt.redraw();
    } else if (visual && command.object) {
      const object = text.object(
        at,
        action,
        command.object === 'a',
        command.count,
      );
      if (object) {
        anchor = object.start;
        prompt.mode = 'VISUAL';
        cursor(text, text.step(object.end, -1));
      }
    } else if (
      visual &&
      (action === 'y' || action === 'd' || action === 'c' || action === 'x')
    ) {
      void operation(
        text,
        at,
        { ...command, operator: action === 'x' ? 'd' : action },
        { shape: visual, spans: text.selection(anchor, at, visual) },
      );
    } else if (visual && action === 'o') {
      cursor(text, anchor);
      anchor = at;
    } else if (
      !visual &&
      (action === 'gr' ||
        action === 'ga' ||
        action === 'gt' ||
        action === 'gc' ||
        action === 'gp')
    ) {
      openReader(action);
    } else if ('iaIAoO'.includes(action) && action.length === 1 && !visual) {
      enter(text, at, action);
    } else if (action === 'p' || action === 'P') {
      if (!visual && command.register === '+') {
        void clipboard
          .read()
          .then((value) =>
            value &&
            prompt.mode === 'NORMAL' &&
            unchanged(version, text.value, at)
              ? put(value, action === 'P', command.count)
              : undefined,
          );
      } else {
        const value = registers.read(command.register);
        if (value && !visual) {
          put(value, action === 'P', command.count);
        }
      }
    } else if ((action === '*' || action === '#') && !visual) {
      const word = text.object(at, 'w', false, 1);
      const value = word ? text.value.slice(word.start, word.end) : '';
      if (value) {
        previousSearch = { value, direction: action === '*' ? 1 : -1 };
        cursor(text, search(text, value, at, previousSearch.direction) ?? at);
      }
    } else if (action === '~' && !visual) {
      const end = text.step(at, command.count);
      const selected = text.value.slice(at, end);
      const selectedText = new Text(selected);
      let toggled = '';
      for (
        let position = 0;
        position < selected.length;
        position = selectedText.step(position, 1)
      ) {
        const character = selectedText.at(position);
        toggled +=
          character === character.toUpperCase()
            ? character.toLowerCase()
            : character.toUpperCase();
      }
      apply(
        { value: text.value, offset: at },
        { value: splice(text.value, at, end, toggled), offset: at },
      );
    } else if (action === 'gv' && lastVisual) {
      anchor = lastVisual.anchor;
      cursor(text, lastVisual.offset);
      prompt.mode =
        lastVisual.shape === 'char'
          ? 'VISUAL'
          : lastVisual.shape === 'line'
            ? 'V-LINE'
            : 'V-BLOCK';
      prompt.redraw();
    } else if (action === 'gi') {
      enter(text, text.normal(lastInsertOffset), 'i');
    } else if (action === 'x' && !visual) {
      void operation(text, at, { ...command, operator: 'd', key: 'l' });
    } else if (action === 'D' || action === 'C' || action === 'Y') {
      void operation(text, at, {
        ...command,
        operator: ({ Y: 'y', D: 'd', C: 'c' } as const)[action],
        key: '$',
      });
    } else if ((action === 'g;' || action === 'g,') && !visual) {
      const record = (action === 'g;' ? undo : redo).at(-1);
      if (record) {
        cursor(text, record.offset);
      }
    } else if (action === 'u' || action === 'ctrl+r') {
      const from = action === 'u' ? undo : redo;
      const to = action === 'u' ? redo : undo;
      for (let n = 0; n < command.count; n++) {
        const record = from.pop();
        if (!record) {
          break;
        }
        to.push(prompt.snapshot());
        prompt.replace(record.value, record.offset);
      }
    } else if (action === '.') {
      const replay = async (start: number): Promise<void> => {
        for (let n = start; n < command.count; n++) {
          if (version !== inputVersion) {
            break;
          }
          const result = repeat?.(current(), prompt.offset);
          if (result !== undefined) {
            return Promise.resolve(result).then((applied) =>
              applied ? replay(n + 1) : undefined,
            );
          }
        }
        return undefined;
      };
      void replay(0);
    } else if (!visual && (action === '/' || action === '?')) {
      query = { value: '', from: at, direction: action === '/' ? 1 : -1 };
      prompt.mode = 'SEARCH';
      prompt.redraw();
    } else if (previousSearch && (action === 'n' || action === 'N')) {
      const reverse = previousSearch.direction === 1 ? -1 : 1;
      const direction = action === 'n' ? previousSearch.direction : reverse;
      cursor(
        text,
        search(text, previousSearch.value, at, direction, command.count) ?? at,
      );
    } else {
      const find = action === ';' || action === ',' ? lastFind : undefined;
      let motionKey = find?.key ?? action;
      if (find && action === ',') {
        motionKey =
          find.key === find.key.toLowerCase()
            ? find.key.toUpperCase()
            : find.key.toLowerCase();
      }
      let motion = text.motion(
        at,
        motionKey,
        command.count,
        find?.argument ?? command.argument,
        command.counted,
      );
      if (
        find &&
        motion?.to === at &&
        (motionKey === 't' || motionKey === 'T')
      ) {
        motion = text.motion(at, motionKey, 2, find.argument);
      }
      if (motion) {
        if (command.argument) {
          lastFind = command;
        }
        cursor(text, motion.to);
      }
    }
    return true;
  };
  return { put };
}
