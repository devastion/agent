import { readFile, stat } from 'node:fs/promises';
import { sessionSecretMask } from '@devastion/lib/permissions';
import { isBashToolResult } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

const headLines = 30;
const errorLines = 20;
const lineLength = 300;
const maxFileBytes = 50 * 1024 * 1024;
const cut = (line: string) => line.slice(0, lineLength);
const errorPattern =
  /\b(?:errors?|failed|failures?|fatal|panic|exception|traceback|assertionerror|FAIL|ERR!)\b|✗|✘/iu;

// Pi keeps only the end of long output, but builds often fail early. The
// digest adds the start and the error lines that the end leaves out.
export function digestOutput(
  full: string,
  shownLines: number,
): string | undefined {
  const lines = full.split('\n');
  const omitted = lines.length - shownLines;
  if (omitted <= 0) {
    return undefined;
  }
  const head = lines.slice(0, Math.min(headLines, omitted)).map(cut);
  const errors: Array<string> = [];
  for (
    let index = head.length;
    index < omitted && errors.length < errorLines;
    index++
  ) {
    const line = lines[index] ?? '';
    if (errorPattern.test(line)) {
      errors.push(cut(`L${index + 1}: ${line}`));
    }
  }
  const start = `Start of the output (lines 1–${head.length} of ${lines.length}):\n${head.join('\n')}`;
  return errors.length
    ? `${start}\n\nError lines from the omitted middle:\n${errors.join('\n')}`
    : start;
}

export default function outputDigest(pi: ExtensionAPI) {
  pi.on('tool_result', async (event) => {
    if (!isBashToolResult(event)) {
      return undefined;
    }
    const truncation = event.details?.truncation;
    const path = event.details?.fullOutputPath;
    if (!truncation?.truncated || !path) {
      return undefined;
    }
    try {
      if ((await stat(path)).size > maxFileBytes) {
        return undefined;
      }
      const digest = digestOutput(
        await readFile(path, 'utf8'),
        truncation.outputLines,
      );
      if (!digest) {
        return undefined;
      }
      const text = `${sessionSecretMask(pi.events).mask(digest)}\n\nEnd of the output:`;
      return { content: [{ type: 'text' as const, text }, ...event.content] };
    } catch {
      return undefined;
    }
  });
}
