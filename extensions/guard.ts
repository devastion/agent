import { relative } from 'node:path';
import {
  errorMessage,
  isDestructive,
  isPathWithin,
  isRecord,
  pathInput,
  privatePath,
  resolveToolPath,
  sessionMask,
} from '@devastion/lib';
import type { Approver } from '@devastion/lib';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

type Approve = (
  approver: Approver,
  subject: 'command' | 'private_file',
  description: string,
  signal?: AbortSignal,
) => Promise<void>;

const fileTools = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);

/**
 * Asks before a command that discards work and before a file tool opens a
 * private file. Subagents ask through their parent. This catches mistakes and
 * is not a security boundary: a command can still do either in another way.
 */
export default function guard(
  pi: ExtensionAPI,
  approve: Approve,
  parent?: ExtensionContext,
) {
  const allowed = new Set<string>();

  pi.on('tool_call', async (event, ctx) => {
    const { mask } = sessionMask(pi.events);
    const ask = (subject: 'command' | 'private_file', description: string) =>
      approve(parent ?? ctx, subject, mask(description), ctx.signal);
    try {
      if (event.toolName === 'bash' || event.toolName === 'jobs') {
        const command = isRecord(event.input) && event.input['command'];
        if (typeof command === 'string' && isDestructive(command)) {
          await ask('command', command);
        }
        return undefined;
      }
      const path = fileTools.has(event.toolName)
        ? pathInput(event.input)
        : undefined;
      if (path === undefined) {
        return undefined;
      }
      const target = resolveToolPath(path, ctx.cwd);
      const shown = isPathWithin(ctx.cwd, target)
        ? relative(ctx.cwd, target)
        : target;
      if (privatePath(shown) && !allowed.has(target)) {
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
