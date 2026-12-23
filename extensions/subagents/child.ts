import { randomUUID } from 'node:crypto';
import {
  executeChild,
  isFileMutation,
  isRecord,
  projectFile,
  projectPath,
  resolveToolPath,
  subagentActivityFinished,
  subagentActivityStarted,
} from '@devastion/lib';
import type { ChildRequest } from '@devastion/lib';
import type {
  ExtensionAPI,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';
import { startChildTelemetry } from '@devastion/telemetry';
import { isTestRole } from './roles.ts';

export async function testTarget(cwd: string, path: string) {
  const relative = projectPath(cwd, resolveToolPath(path, cwd));
  if (
    !relative ||
    !/(?:^|\/)(?:tests?|__tests__)\/.+|\.(?:test|spec)\.[^/]+$/u.test(relative)
  ) {
    return false;
  }
  const state = await projectFile(cwd, relative);
  return state === 'file' || state === 'missing';
}

function restrictTests(pi: ExtensionAPI, name: string, cwd: string) {
  pi.on('tool_call', async (event, context) => {
    if (!isFileMutation(event.toolName)) {
      return undefined;
    }
    const input: unknown = event.input;
    const path = isRecord(input) ? input['path'] : undefined;
    if (
      typeof path === 'string' &&
      (await testTarget(cwd, path).catch(() => false))
    ) {
      return undefined;
    }
    return {
      block: true,
      reason: `${name} can only modify test files in the workspace.`,
    };
  });
}

export async function runChild(
  request: ChildRequest & {
    toolCallId?: string;
    queuedAt?: number;
    extensions?: ReadonlyArray<InlineExtension>;
  },
) {
  const { pi, context, signal, role, kind, toolCallId, queuedAt } = request;
  // Refuse a write before other extensions act on it.
  const extensions: Array<InlineExtension> = [
    ...(isTestRole(role.name)
      ? [
          (pi: ExtensionAPI) =>
            restrictTests(pi, role.name, request.cwd ?? context.cwd),
        ]
      : []),
    ...(request.extensions ?? []),
  ];
  const telemetry = startChildTelemetry(context, {
    kind,
    role: role.name,
    tools: role.tools,
    toolCallId,
    queuedAt,
  });
  const activityId = kind === 'subagent' ? randomUUID() : undefined;
  const emit = (channel: string, value: unknown) => {
    try {
      pi.events.emit(channel, value);
    } catch {
      // Activity display must not affect delegated work.
    }
  };
  if (activityId) {
    emit(subagentActivityStarted, { id: activityId, name: role.name });
  }
  let outcome: 'success' | 'error' | 'cancelled' | 'truncated' | 'deferred' =
    'error';
  try {
    const result = await executeChild(request, extensions, (event) =>
      telemetry?.observe(event, signal.aborted),
    );
    outcome = result.outcome;
    telemetry?.finish(result.outcome);
    return result;
  } catch (error) {
    outcome = signal.aborted ? 'cancelled' : 'error';
    telemetry?.finish(outcome);
    throw error;
  } finally {
    if (activityId) {
      emit(subagentActivityFinished, { id: activityId, outcome });
    }
  }
}
