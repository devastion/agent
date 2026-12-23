import { isRecord } from '@devastion/lib/diagnostics';
import { credentialFieldPattern, redact } from '@devastion/lib/permissions';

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
        credentialFieldPattern.test(key) &&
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
