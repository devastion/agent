import { confirmCommandPreview } from '@devastion/lib/ui';
import type { Approver } from '@devastion/lib';
import type { ApprovalDecider } from '@devastion/telemetry';
import type { SandboxPolicy } from './policy.ts';

function confirmCommand(
  approver: Approver,
  title: string,
  preview: string,
  signal: AbortSignal | undefined,
) {
  const { confirm, custom, notify } = approver.ui;
  if (approver.mode !== 'tui' || !custom || !notify) {
    return confirm(title, preview, { ...(signal && { signal }) });
  }
  return confirmCommandPreview(
    { mode: approver.mode, ui: { custom, notify } },
    title,
    preview,
    signal,
  );
}

class ApprovalError extends Error {
  readonly decider: ApprovalDecider;
  constructor(message: string, decider: ApprovalDecider) {
    super(message);
    this.decider = decider;
  }
}

/** Tells who refused an approval. */
export function deniedBy(error: unknown): ApprovalDecider {
  return error instanceof ApprovalError ? error.decider : 'user';
}

/** Resolves with who approved the operation, or throws. */
export async function requireApproval(
  decision: SandboxPolicy['network'],
  approver: Approver,
  title: string,
  description: string,
  signal?: AbortSignal,
  automatic = false,
): Promise<ApprovalDecider> {
  signal?.throwIfAborted();
  if (decision === 'allow') {
    return 'policy';
  }
  if (decision === 'deny') {
    throw new ApprovalError(`${title} denied by sandbox policy.`, 'policy');
  }
  const preview = description.replaceAll(
    /[^\P{Cc}\n]|\p{Cf}|\p{Zl}|\p{Zp}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
  if (preview.length > 2048) {
    throw new ApprovalError(
      `${title} requires a command preview of at most 2,048 characters.`,
      'preview_limit',
    );
  }
  if (automatic) {
    return 'yolo';
  }
  if (!approver.hasUI) {
    throw new ApprovalError(
      `${title} requires an interactive approver.`,
      'no_approver',
    );
  }
  const approved = await confirmCommand(approver, title, preview, signal);
  signal?.throwIfAborted();
  if (!approved) {
    throw new ApprovalError(`${title} declined.`, 'user');
  }
  return 'user';
}
