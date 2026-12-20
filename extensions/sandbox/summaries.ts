import type { exactRedactor } from '@devastion/lib';
import type {
  SessionBeforeCompactEvent,
  SessionBeforeTreeEvent,
} from '@earendil-works/pi-coding-agent';

type Redactor = ReturnType<typeof exactRedactor>;

function summaryData<T>(redactor: Redactor, input: T): T {
  const masked = redactor.data(input);
  if (masked === input) {
    return masked;
  }
  const serialized = JSON.stringify(masked, (key, value: unknown) => {
    if (redactor.mask(key) !== key) {
      throw new Error('A summary field name contains a configured secret.');
    }
    return value;
  });
  if (redactor.mask(serialized) !== serialized) {
    throw new Error('Serialized summary content contains a configured secret.');
  }
  return masked;
}

export function redactCompaction(
  redactor: Redactor,
  { preparation, customInstructions }: SessionBeforeCompactEvent,
) {
  if (
    customInstructions !== undefined &&
    redactor.mask(customInstructions) !== customInstructions
  ) {
    return { cancel: true };
  }
  try {
    const { messagesToSummarize, turnPrefixMessages, previousSummary } =
      preparation;
    Object.assign(
      preparation,
      summaryData(redactor, {
        messagesToSummarize,
        turnPrefixMessages,
        previousSummary,
      }),
    );
    return undefined;
  } catch {
    return { cancel: true };
  }
}

export function redactBranchSummary(
  redactor: Redactor,
  { preparation }: SessionBeforeTreeEvent,
) {
  const { entriesToSummarize, customInstructions, userWantsSummary } =
    preparation;
  if (!userWantsSummary) {
    return undefined;
  }
  try {
    const entries = summaryData(redactor, entriesToSummarize);
    if (entries !== entriesToSummarize) {
      for (const [index, entry] of entries.entries()) {
        entriesToSummarize[index] = entry;
      }
    }
    return customInstructions === undefined
      ? undefined
      : { customInstructions: redactor.mask(customInstructions) };
  } catch {
    return { cancel: true };
  }
}
