import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { SandboxPolicy } from './policy.ts';

export type Approval = {
  hasUI: boolean;
  ui: Pick<ExtensionContext['ui'], 'confirm'>;
};

export function isDestructive(command: string) {
  const commands = command.split(/[\n;&|]/u);
  return commands.some(
    (part) =>
      /(?:^|[\s/])rm\s+(?:[^\s]+\s+)*(?:-[a-z]*r[a-z]*|--recursive)(?=\s|$)/iu.test(
        part,
      ) ||
      /(?:^|[\s/])git\s+(?:[^\s]+\s+)*clean\s+(?:[^\s]+\s+)*(?:-[a-z]*f[a-z]*|--force)(?=\s|$)/u.test(
        part,
      ) ||
      /(?:^|[\s/])git\s+(?:[^\s]+\s+)*reset\s+(?:[^\s]+\s+)*--hard(?=\s|$)/u.test(
        part,
      ),
  );
}

export async function requireApproval(
  decision: SandboxPolicy['network'],
  approver: Approval,
  title: string,
  description: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (decision === 'allow') {
    return;
  }
  if (decision === 'deny') {
    throw new Error(`${title} denied by sandbox policy.`);
  }
  if (!approver.hasUI) {
    throw new Error(`${title} requires an interactive approver.`);
  }
  const preview = stripTerminalSequences(description).slice(0, 2048);
  const approved = await approver.ui.confirm(title, preview, {
    ...(signal && { signal }),
  });
  signal?.throwIfAborted();
  if (!approved) {
    throw new Error(`${title} declined.`);
  }
}
