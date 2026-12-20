// oxlint-disable-next-line quality/no-unsafe-dictionary-type -- Values from external inputs must be narrowed at each read.
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
