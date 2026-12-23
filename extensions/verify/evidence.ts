import type {
  AgentBeforeSettleEvent,
  SessionBoundaryDraft,
} from '@earendil-works/pi-coding-agent';

export type CheckResult = {
  readonly command: string;
  readonly code: number | null;
  readonly durationMs: number;
  readonly failure: string;
};

const failureOutputLimit = 3000;
const diagnosticLine =
  /\b(?:FAIL(?:ED)?|AssertionError|Traceback|error TS\d+)\b|(?:panic:|Error:)|expected .+? to be/iu;

export function failureExcerpt(text: string): string {
  if (text.length <= failureOutputLimit) {
    return text;
  }
  const marker = '[intermediate output omitted]';
  const tailLimit = failureOutputLimit - marker.length - 1;
  const lines = text.split(/\r?\n/u);
  const index = lines.findIndex((line) => diagnosticLine.test(line));
  if (index < 0) {
    return `${marker}\n${text.slice(-tailLimit)}`;
  }
  const first = lines
    .slice(Math.max(0, index - 2), Math.min(lines.length, index + 6))
    .join('\n')
    .slice(0, 1900);
  const tail = text.slice(
    -(failureOutputLimit - first.length - marker.length - 2),
  );
  return `${first}\n${marker}\n${tail}`;
}

export function verificationEvidence(
  results: ReadonlyArray<CheckResult>,
): string {
  const checks = results.map(({ command, code, durationMs }) => {
    const status =
      code === 0
        ? 'passed (exit 0)'
        : code === null
          ? 'did not finish'
          : `failed (exit ${code})`;
    return `- ${command}: ${status} · ${durationMs} ms`;
  });
  return [
    'Treat these results as applying only to the workspace state at the time these commands ran.',
    ...checks,
  ].join('\n');
}

export function evidenceEntry(content: string) {
  return {
    type: 'custom_message' as const,
    customType: 'agent:verification',
    content,
    display: true,
  };
}

export function staleEvidence(event: Pick<AgentBeforeSettleEvent, 'entries'>): {
  entries: Array<SessionBoundaryDraft>;
  continue: true;
} {
  return {
    entries: [
      ...event.entries,
      evidenceEntry(
        'Verification evidence is stale after later file edits. Rerun the relevant checks before relying on earlier results.',
      ),
    ],
    continue: true,
  };
}

/** Adds bounded failure details and a repair instruction to the check summary. */
export function fixPrompt(results: ReadonlyArray<CheckResult>): string {
  const sections = results
    .values()
    .filter(({ code }) => code !== 0)
    .map(({ command, code, failure }) => {
      const longest = Math.max(
        2,
        ...Array.from(failure.matchAll(/`+/gu), ([run]) => run.length),
      );
      const fence = '`'.repeat(longest + 1);
      const status =
        code === null ? 'did not finish' : `failed with exit code ${code}`;
      return `\`${command}\` ${status}:\n\n${fence}text\n${failure.trim() || '(no output)'}\n${fence}`;
    })
    .toArray();
  return [
    'Find the cause of these failed checks and fix it.',
    ...sections,
  ].join('\n\n');
}
