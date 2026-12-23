import { relative } from 'node:path';
import { errorMessage, isRecord } from '@devastion/lib/diagnostics';
import {
  isPathWithin,
  pathFromToolInput,
  isPrivatePath,
  resolveToolPath,
} from '@devastion/lib/files';
import { sessionSecretMask } from '@devastion/lib/permissions';
import type { ApprovalContext } from '@devastion/lib/permissions';
import { isPotentiallyDestructiveCommand } from './destructive-commands.ts';
import { needsOverwriteApproval } from './overwrite-approval.ts';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

type Approve = (
  approver: ApprovalContext,
  subject: 'command' | 'private_file',
  description: string,
  signal?: AbortSignal,
) => Promise<void>;

const fileTools = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);

export default function guard(
  pi: ExtensionAPI,
  approve: Approve,
  parent?: ExtensionContext,
) {
  const allowed = new Set<string>();

  pi.on('tool_call', async (event, ctx) => {
    const { mask } = sessionSecretMask(pi.events);
    const ask = (subject: 'command' | 'private_file', description: string) =>
      approve(parent ?? ctx, subject, mask(description), ctx.signal);
    try {
      if (event.toolName === 'bash' || event.toolName === 'jobs') {
        const command = isRecord(event.input) && event.input['command'];
        if (
          typeof command === 'string' &&
          (isPotentiallyDestructiveCommand(command) ||
            (await needsOverwriteApproval(command, ctx.cwd)))
        ) {
          await ask('command', command);
        }
        return undefined;
      }
      const path = fileTools.has(event.toolName)
        ? pathFromToolInput(event.input)
        : undefined;
      if (path === undefined) {
        return undefined;
      }
      const target = resolveToolPath(path, ctx.cwd);
      const shown = isPathWithin(ctx.cwd, target)
        ? relative(ctx.cwd, target)
        : target;
      if (isPrivatePath(shown) && !allowed.has(target)) {
        await ask('private_file', `${event.toolName} ${shown}`);
        allowed.add(target);
      }
      return undefined;
    } catch (error) {
      return {
        block: true,
        reason: `${errorMessage(error)} Do not try another way to do this. Continue without it or ask the user.`,
      };
    }
  });
}
