import { isRecord } from './record.ts';
import type { EventBus } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences } from '@earendil-works/pi-tui';

export const redactionMarker = /\[REDACTED:[A-Z_]+\]/u;
const field =
  /(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|(?:access|refresh|auth|session|id|bearer)?[_-]?token|password|passwd|(?:client[_-]?)?secret(?:[_-]?access[_-]?key)?|private[_-]?key|authorization)/iu;
const credential = new RegExp(`(?:^|[_-])${field.source}$`, 'iu');
const incompleteAssignment = new RegExp(
  String.raw`((?:\b|_)${field.source}["']?[ \t]*(?::|=(?![=>]))[ \t]*)(?:"(?:[^"\\]|\\.)*|'[^']*)$`,
  'iu',
);
const assignment = new RegExp(
  String.raw`((?:\b|_)${field.source}["']?[ \t]*(?::|=(?![=>]))[ \t]*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;&"'{}]+)`,
  'giu',
);

export function redact(text: string): string {
  return text
    .replaceAll(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gu,
      '[REDACTED:PRIVATE_KEY]',
    )
    .replaceAll(
      /\b(?:sk-(?:ant-|proj-)?[\w-]{16,}|(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza)[\w-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}\b)/gu,
      '[REDACTED:API_KEY]',
    )
    .replaceAll(
      /(\b(?:Bearer|Basic)[ \t]+)[\w.+/~=-]{6,}/giu,
      '$1[REDACTED:AUTH]',
    )
    .replaceAll(/(\b[a-z][\w+.-]{0,32}:\/\/)[^\s/@]+@/giu, '$1[REDACTED:AUTH]@')
    .replace(incompleteAssignment, '$1[REDACTED:INCOMPLETE]')
    .replaceAll(assignment, (match, prefix: string, value: string) => {
      const quote =
        value.startsWith('"') || value.startsWith("'") ? value[0] : '';
      if (
        !quote &&
        /^(?:string|number|boolean|undefined|null|false|true|Bearer|Basic)$/iu.test(
          value,
        )
      ) {
        return match;
      }
      return `${prefix}${quote}[REDACTED:SECRET]${quote}`;
    });
}

export function redactData<T>(data: T, mask = redact): T {
  const copy = structuredClone(data);
  const seen = new WeakSet<object>();
  function visit(value: unknown, depth: number) {
    if (depth > 64) {
      throw new Error('Unsupported redaction depth');
    }
    if (!Array.isArray(value) && !isRecord(value)) {
      return;
    }
    if (seen.has(value)) {
      return;
    }
    seen.add(value);
    for (const [key, item] of Object.entries(value)) {
      if (mask(key) !== key) {
        throw new Error('Unsafe field name');
      }
      if (
        credential.test(key) &&
        item !== null &&
        item !== undefined &&
        item !== ''
      ) {
        Object.defineProperty(value, key, { value: '[REDACTED:SECRET]' });
        continue;
      }
      if (typeof item !== 'string') {
        visit(item, depth + 1);
        continue;
      }
      const masked = mask(item);
      if (masked !== item) {
        Object.defineProperty(value, key, { value: masked });
      }
    }
  }
  const root = { copy };
  visit(root, 0);
  return root.copy;
}

export function installMask(events: EventBus) {
  const values = new Set<string>();
  let ordered: Array<string> = [];
  const mask = (text: string) => {
    for (const value of ordered) {
      text = text.replaceAll(value, '[REDACTED:EXACT]');
    }
    return redact(text);
  };
  const off = events.on('secretify:register', (data) => {
    if (!isRecord(data) || !Array.isArray(data['values'])) {
      return;
    }
    for (const value of data['values']) {
      if (typeof value !== 'string' || !value) {
        continue;
      }
      values.add(value);
      const normalized = stripTerminalSequences(value).replaceAll('\r', '');
      if (normalized) {
        values.add(normalized);
      }
      values.add(JSON.stringify(value).slice(1, -1));
      values.add(encodeURIComponent(value.toWellFormed()));
      values.add(Buffer.from(value).toString('base64'));
      values.add(Buffer.from(value).toString('base64url'));
    }
    ordered = [...values].sort((a, b) => b.length - a.length);
  });
  const query = events.on('secretify:mask', (callback) => {
    if (typeof callback === 'function') {
      // oxlint-disable-next-line quality/no-reflect-apply -- EventBus has no event-specific types.
      Reflect.apply(callback, undefined, [
        mask,
        ordered.some((value) => value.includes('\n')),
      ]);
    }
  });
  return {
    mask,
    close: () => {
      off();
      query();
      values.clear();
      ordered = [];
    },
  };
}

export function sessionMask(events: EventBus) {
  const result = { mask: redact, multiline: false };
  events.emit('secretify:mask', (mask: typeof redact, multiline: boolean) => {
    result.mask = mask;
    result.multiline = multiline;
  });
  return result;
}

export function exactRedactor(values: ReadonlyArray<string>) {
  const unique = [...new Set(values.filter(Boolean))].sort(
    (left, right) => right.length - left.length,
  );
  const pattern = unique.length
    ? new RegExp(unique.map((value) => RegExp.escape(value)).join('|'), 'gu')
    : undefined;
  const marker = '[REDACTED:EXACT]';
  const mask = (text: string) =>
    pattern ? text.replaceAll(pattern, marker) : text;

  function data<T>(value: T): T {
    if (!pattern) {
      return value;
    }
    const root = { value: structuredClone(value) };
    const seen = new WeakSet<object>();
    function visit(item: unknown) {
      if ((!isRecord(item) && !Array.isArray(item)) || seen.has(item)) {
        return;
      }
      seen.add(item);
      for (const [key, child] of Object.entries(item)) {
        const maskedKey = mask(key);
        if (maskedKey !== key) {
          if (Object.hasOwn(item, maskedKey)) {
            throw new Error('Exact redaction field-name collision.');
          }
          Object.defineProperty(item, maskedKey, {
            value: child,
            enumerable: true,
            configurable: true,
            writable: true,
          });
          Reflect.deleteProperty(item, key);
          if (typeof child === 'string') {
            const masked = mask(child);
            if (masked !== child) {
              Object.defineProperty(item, maskedKey, { value: masked });
            }
          } else {
            visit(child);
          }
          continue;
        }
        if (typeof child === 'string') {
          const masked = mask(child);
          if (masked !== child) {
            Object.defineProperty(item, key, { value: masked });
          }
        } else {
          visit(child);
        }
      }
    }
    visit(root);
    return root.value;
  }

  function stream(emit: (text: string) => void) {
    let pending = '';
    function consume(chunk: string, retain: number) {
      pending += chunk;
      let end = Math.max(0, pending.length - retain);
      if (end > 0 && /[\uD800-\uDBFF]/u.test(pending.charAt(end - 1))) {
        end--;
      }
      let output = '';
      let offset = 0;
      if (pattern) {
        for (const match of pending.matchAll(pattern)) {
          if (match.index >= end) {
            break;
          }
          output += pending.slice(offset, match.index) + marker;
          offset = match.index + match[0].length;
        }
      }
      end = Math.max(end, offset);
      output += pending.slice(offset, end);
      pending = pending.slice(end);
      if (output) {
        emit(output);
      }
    }
    return {
      push: (chunk: string) =>
        consume(chunk, Math.max(0, (unique[0]?.length ?? 0) - 1)),
      finish: () => consume('', 0),
    };
  }
  return { mask, data, stream };
}
