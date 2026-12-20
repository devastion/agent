import { confirmCommandPreview } from '@devastion/lib/ui';
import type { OverlayHost } from '@devastion/lib/ui';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { SandboxPolicy } from './policy.ts';

export type Approval = {
  sessionManager?: ExtensionContext['sessionManager'];
  hasUI: boolean;
  mode?: ExtensionContext['mode'];
  ui: Pick<ExtensionContext['ui'], 'confirm'> & Partial<OverlayHost['ui']>;
};

function confirmCommand(
  approver: Approval,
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
  const preview = description.replaceAll(
    /[^\P{Cc}\n]|\p{Cf}|\p{Zl}|\p{Zp}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
  if (preview.length > 2048) {
    throw new Error(
      `${title} requires a command preview of at most 2,048 characters.`,
    );
  }
  const approved = await confirmCommand(approver, title, preview, signal);
  signal?.throwIfAborted();
  if (!approved) {
    throw new Error(`${title} declined.`);
  }
}
