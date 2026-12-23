import { randomUUID } from 'node:crypto';
import {
  isFileMutationTool,
  pathFromToolInput,
  classifyProjectFile,
  projectRelativePath,
  resolveToolPath,
} from '@devastion/lib/files';
import { resolveChildModel, runChildSession } from '@devastion/lib/sessions';
import type { ChildSessionRequest } from '@devastion/lib/sessions';
import {
  subagentActivityStarted,
  subagentActivityFinished,
} from './activity-events.ts';
import type { SubagentActivityOutcome } from './activity-events.ts';
import type {
  ExtensionAPI,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';
import { startChildTelemetry } from '@devastion/telemetry';
import { directModel } from '../model-router.ts';
import { isTestRole } from './roles.ts';

export async function testTarget(cwd: string, path: string) {
  const relative = projectRelativePath(cwd, resolveToolPath(path, cwd));
  if (
    !relative ||
    !/(?:^|\/)(?:tests?|__tests__)\/.+|\.(?:test|spec)\.[^/]+$/u.test(relative)
  ) {
    return false;
  }
  const state = await classifyProjectFile(cwd, relative);
  return state === 'file' || state === 'missing';
}

function restrictTests(pi: ExtensionAPI, name: string, cwd: string) {
  pi.on('tool_call', async (event, context) => {
    if (!isFileMutationTool(event.toolName)) {
      return undefined;
    }
    const path = pathFromToolInput(event.input);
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

export function childModel(
  role: ChildSessionRequest['role'],
  context: ChildSessionRequest['context'],
) {
  const model = directModel(context, resolveChildModel(role, context));
  if (!model) {
    throw new Error('Unknown model in the router.build option.');
  }
  return model;
}

export async function runChild(
  request: ChildSessionRequest & {
    toolCallId?: string;
    queuedAt?: number;
    extensions?: ReadonlyArray<InlineExtension>;
  },
) {
  const { pi, context, signal, role, kind, toolCallId, queuedAt } = request;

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
      // A failing activity listener must not interrupt the child or mask its result.
    }
  };
  if (activityId) {
    emit(subagentActivityStarted, { id: activityId, name: role.name });
  }
  let outcome: SubagentActivityOutcome = 'error';
  try {
    const model = request.model ?? childModel(role, context);
    const result = await runChildSession(
      { ...request, model },
      extensions,
      (event) => telemetry?.observe(event, signal.aborted),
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
