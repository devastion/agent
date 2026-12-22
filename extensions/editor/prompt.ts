import { modalKey, printable } from '@devastion/lib/ui';
import { matchesKey } from '@earendil-works/pi-tui';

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
import { promptSearch } from './prompt-search.ts';
import { isJump, leaders } from './shortcuts.ts';
import type { ReaderShortcut, Shortcut } from './shortcuts.ts';
import { Text } from './text.ts';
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

export function connectPrompt(
  prompt: PromptEditor,
  registers: Registers,
  clipboard: Clipboard,
  openReader: (shortcut: ReaderShortcut, count?: number) => void,
  warn: (message: string) => void,
  leaderAction: (action: string) => void = () => undefined,
  mask: (text: string) => string = (text) => text,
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

  const search = promptSearch(prompt, cursor);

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

  function edit(
    text: Text,
    at: number,
    transform: (source: Text, offset: number) => Snapshot | undefined,
  ) {
    const replay = (source: Text, offset: number) => {
      const after = transform(source, offset);
      if (!after) {
        return false;
      }
      if (source.value === after.value) {
        cursor(source, after.offset);
      } else {
        apply({ value: source.value, offset }, after);
      }
      return true;
    };
    if (replay(text, at)) {
      repeat = replay;
    }
  }

  const warnPutLimit = () => warn('Vim put would make the draft too large.');

  function put(value: Register, before: boolean, count = 1, prepare = false) {
    const paste = (text: Text, offset: number) => {
      const safe = { ...value, parts: value.parts.map(mask) };
      const next = insertRegister(text, offset, safe, before, count);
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
      if (!draft && prompt.mode === 'INSERT') {
        const text = new Text(prompt.host.getText());
        prompt.cursor(text, text.value.length);
      }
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

  const invalidate = () => {
    inputVersion++;
    repeat = undefined;
    prompt.closeShortcuts();
  };

  prompt.reset = () => {
    prompt.closeShortcuts();
    inputVersion++;
    undo.length = redo.length = 0;
    insert = undefined;
    repeat = undefined;
    lastVisual = undefined;
    lastFind = undefined;
    search.reset();
    lastInsertOffset = 0;
    replacing = undefined;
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
  prompt.leaveInsert = (at = prompt.offset) => {
    lastInsertOffset = at;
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
        : (text, offset) => {
            const value = splice(text.value, offset, offset, entered);
            if (startsShellCommand(text.value, value)) {
              warn(
                'Use the explicit shell preparation action or copy the text.',
              );
              return false;
            }
            apply(
              { value: text.value, offset },
              { value, offset: offset + entered.length },
            );
            return true;
          };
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
    const replay = (next: Text, position: number) =>
      operation(next, position, command, rerange?.(next, position));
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
        repeat = replay;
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
        repeat = replay;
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
          repeat = replay;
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
  prompt.pendingPrefix = () =>
    leaderPending ? 'Space' : keys.shortcut ? 'g' : undefined;
  prompt.cancelPrefix = () => {
    keys.reset();
    leaderPending = false;
  };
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

  function runLeader(action: string) {
    const version = inputVersion;
    const value = prompt.host.getText();
    const at = prompt.offset;
    const before = { value, offset: at };
    if (action === 'clear') {
      repeat = undefined;
      apply(before, { value: '', offset: 0 });
    } else if (action === 'file') {
      begin({ value: splice(value, at, at, '@'), offset: at + 1 }, before);
    } else if (action === 'clipboard') {
      void clipboard.read().then((value) => {
        if (
          value &&
          prompt.mode === 'NORMAL' &&
          unchanged(version, before.value, at)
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
    } else {
      leaderAction(action);
    }
  }

  function runShortcut(item: Shortcut) {
    if (
      prompt.mode !== 'NORMAL' ||
      keys.pending ||
      leaderPending ||
      item.mode === 'Reader'
    ) {
      return;
    }
    inputVersion++;
    if (item.leader) {
      runLeader(item.leader);
    } else if (item.key === 'gu' || item.key === 'gU') {
      keys.startCase(item.key);
    } else {
      runCommand(
        { key: item.key, count: 1, counted: false, register: '"' },
        current(),
        prompt.offset,
      );
    }
  }

  prompt.modalInput = (data) => {
    inputVersion++;
    const text = current();
    const at = prompt.offset;
    const visual = shape();
    const key = modalKey(data);
    if (search.handleSearch(data, text)) {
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
      prompt.cancelPrefix();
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
      const action = leaders.get(matchesKey(data, 'space') ? 'Space' : key);
      if (action) {
        runLeader(action);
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
    return runCommand(command, text, at, printable(data));
  };

  function runCommand(
    command: Command,
    text: Text,
    at: number,
    typed?: string,
  ) {
    const version = inputVersion;
    const visual = shape();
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
    if (!visual && !command.operator && isJump(action)) {
      openReader(action, command.count);
      return true;
    }
    if (
      !visual &&
      !command.operator &&
      (((action === 'j' || action === 'k') && typed === action) ||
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
      const replacement = command.argument.repeat(command.count);
      edit(text, at, (source, offset) => {
        const { end } = source.bounds(source.line(offset));
        if (command.count > source.cell(end) - source.cell(offset)) {
          return undefined;
        }
        return {
          value: splice(
            source.value,
            offset,
            source.step(offset, command.count),
            replacement,
          ),
          offset,
        };
      });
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
      edit(text, at, (source, offset) => {
        const line = source.line(offset);
        const next = source.lines[line + 1];
        if (next === undefined) {
          return undefined;
        }
        const end = source.bounds(line).end;
        const nextEnd = source.bounds(line + 1).end;
        const right = source.value.slice(next, nextEnd).trimStart();
        const left = source.value
          .slice(source.bounds(line).start, end)
          .trimEnd();
        return {
          value: splice(
            source.value,
            source.bounds(line).start,
            nextEnd,
            action === 'gJ' ? `${left}${right}` : `${left} ${right}`,
          ),
          offset: end,
        };
      });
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
      search.word(text, at, action);
    } else if (action === '~' && !visual) {
      edit(text, at, (source, offset) => {
        const end = Math.min(
          source.bounds(source.line(offset)).end,
          source.step(offset, command.count),
        );
        const selected = source.value.slice(offset, end);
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
        return {
          value: splice(source.value, offset, end, toggled),
          offset: offset + toggled.length,
        };
      });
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
      const { end } = text.bounds(text.line(lastInsertOffset));
      enter(text, Math.min(lastInsertOffset, end), 'i');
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
      search.start(at, action);
    } else if (action === 'n' || action === 'N') {
      search.repeat(text, at, action, command.count);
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
  }
  function unavailableEdit(key: string) {
    if (key === 'gv' && !lastVisual) {
      return 'No previous selection.';
    }
    if (key === 'g;' && !undo.length) {
      return 'No previous edit.';
    }
    if (key === 'g,' && !redo.length) {
      return 'No next edit.';
    }
    return undefined;
  }
  return { put, runShortcut, unavailableEdit, invalidate };
}
