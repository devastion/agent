import type { Approver } from '@devastion/lib';
import { recordApproval } from '@devastion/telemetry';
import type { ApprovalSubject } from '@devastion/telemetry';
import { deniedBy, requireApproval } from './approvals.ts';
import type { SandboxPolicy } from './policy.ts';
import type { ApprovalState } from './approval-state.ts';

const titles: Record<ApprovalSubject, string> = {
  network: 'Network access',
  command: 'Destructive operation',
  overwrite: 'Destructive operation',
  restore: 'Destructive operation',
  private_file: 'Private file access',
};

/** Applies the policy to requests and asks the user one question at a time. */
export function approvalQueue(
  policy: Pick<SandboxPolicy, 'network' | 'destructiveCommands'>,
  mask: (text: string) => string,
  state?: ApprovalState,
) {
  let pending = Promise.resolve();
  return function approve(
    approver: Approver,
    subject: ApprovalSubject,
    description: string,
    signal?: AbortSignal,
  ) {
    const decision =
      subject === 'network' ? policy.network : policy.destructiveCommands;
    const prompt = () =>
      requireApproval(
        decision,
        approver,
        titles[subject],
        mask(description),
        signal,
        state?.appliesTo(subject) ?? false,
      ).then(
        (decider) => recordApproval(approver, subject, 'approved', decider),
        (error: unknown) => {
          recordApproval(
            approver,
            subject,
            signal?.aborted ? 'cancelled' : 'denied',
            deniedBy(error),
          );
          throw error;
        },
      );
    if (decision !== 'ask' || !approver.hasUI) {
      return prompt();
    }
    const next = pending.then(prompt);
    pending = next.catch(() => undefined);
    return next;
  };
}
