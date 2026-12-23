import { sanitizeTerminalText } from '@devastion/lib/ui';

const maxEvidence = 500;

export interface Verdict {
  readonly result: 'pass' | 'fail' | 'unverified';
  readonly evidence: string;
}

export function parseCriteria(text: string): Array<string> {
  return sanitizeTerminalText(text)
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^(?:[-*•]|\d+[.)])\s+/u, '')
        .replace(/^\[[ x]\]\s+/iu, '')
        .trim(),
    )
    .filter((line) => line !== '' && !line.startsWith('#'));
}

export function parseVerdicts(
  text: string,
  count: number,
): Array<Verdict> | undefined {
  const verdicts = new Map<number, Verdict>();
  const lines = sanitizeTerminalText(text).matchAll(
    /^[ \t>*-]*(\d+)[ \t*]*[:.)][ \t*]*(pass|fail|unverified)\b[ \t*:–—-]*(.*)$/gimu,
  );
  for (const [, id, result, evidence = ''] of lines) {
    const kind = result?.toLowerCase();
    if (kind === 'pass' || kind === 'fail' || kind === 'unverified') {
      verdicts.set(Number(id), {
        result: kind,
        evidence: evidence.trim().slice(0, maxEvidence),
      });
    }
  }
  if (!verdicts.size) {
    return undefined;
  }
  return Array.from(
    { length: count },
    (_, index) =>
      verdicts.get(index + 1) ?? {
        result: 'unverified',
        evidence: 'The verifier did not report on this.',
      },
  );
}
