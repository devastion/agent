import { isRecord } from '@devastion/lib';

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

  // Copy containers and leave everything else alone. A request can hold an
  // AbortSignal, which only works as the original object.
  function data<T>(value: T): T {
    if (!pattern) {
      return value;
    }
    const copies = new WeakMap<object, object>();
    function put(target: object, name: string, item: unknown) {
      const set = (copy: unknown) =>
        Object.defineProperty(target, name, {
          value: copy,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      if (typeof item === 'string') {
        set(mask(item));
        return;
      }
      const list = Array.isArray(item);
      if (
        (!list && !isRecord(item)) ||
        ArrayBuffer.isView(item) ||
        (!list && Object.keys(item).length === 0)
      ) {
        set(item);
        return;
      }
      const known = copies.get(item);
      if (known) {
        set(known);
        return;
      }
      const copy = list ? [] : {};
      copies.set(item, copy);
      set(copy);
      for (const [key, child] of Object.entries(item)) {
        const field = mask(key);
        if (Object.hasOwn(copy, field)) {
          throw new Error('Exact redaction field-name collision.');
        }
        put(copy, field, child);
      }
    }
    const root = { value };
    put(root, 'value', value);
    return root.value;
  }

  // Hold back only text that could begin a value. Holding more would keep the
  // last line of a command that goes quiet, such as a server that is ready.
  function heldLength(text: string) {
    const longest = Math.min(text.length, (unique[0]?.length ?? 0) - 1);
    for (let length = longest; length > 0; length--) {
      const end = text.slice(-length);
      if (
        unique.some((value) => value.length > length && value.startsWith(end))
      ) {
        return length;
      }
    }
    return 0;
  }

  function stream(emit: (text: string) => void) {
    let pending = '';
    function consume(chunk: string, isLast: boolean) {
      pending += chunk;
      let end = isLast ? pending.length : pending.length - heldLength(pending);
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
      push: (chunk: string) => consume(chunk, false),
      finish: () => consume('', true),
    };
  }
  return { mask, data, stream };
}
