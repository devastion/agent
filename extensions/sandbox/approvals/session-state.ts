import type { ApprovalSubject } from '@devastion/lib/permissions';

const eligible = new Set<ApprovalSubject>(['command', 'overwrite']);

export function createApprovalState() {
  let enabled = false;
  return {
    get enabled() {
      return enabled;
    },
    enable() {
      enabled = true;
    },
    disable() {
      enabled = false;
    },
    reset() {
      enabled = false;
    },
    appliesTo(subject: ApprovalSubject) {
      return enabled && eligible.has(subject);
    },
  };
}

export type ApprovalState = ReturnType<typeof createApprovalState>;
