import {
  executeChild,
  projectFile,
  projectPath,
  resolveToolPath,
} from '@devastion/lib';
import type { ChildRequest } from '@devastion/lib';
import type {
  ExtensionAPI,
  InlineExtension,
} from '@earendil-works/pi-coding-agent';
import { sandboxExtension } from '../sandbox/index.ts';
import type { Sandbox } from '../sandbox/runtime.ts';
import { startChildTelemetry } from '../telemetry/index.ts';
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

function restrictTests(pi: ExtensionAPI, name: string) {
  pi.on('tool_call', async (event, context) => {
    if (event.toolName !== 'write' && event.toolName !== 'edit') {
      return undefined;
    }
    const path = event.input['path'];
    if (
      typeof path === 'string' &&
      (await testTarget(context.cwd, path).catch(() => false))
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
    sandbox?: Sandbox | undefined;
    toolCallId?: string;
    queuedAt?: number;
    childExtension?: InlineExtension | undefined;
  },
) {
  const {
    sandbox,
    context,
    signal,
    role,
    childExtension,
    kind,
    toolCallId,
    queuedAt,
  } = request;
  const extensions: Array<InlineExtension> = [];
  if (sandbox) {
    extensions.push(
      sandboxExtension(sandbox, context, childExtension !== undefined),
    );
  }
  if (isTestRole(role.name)) {
    extensions.push((pi) => restrictTests(pi, role.name));
  }
  if (childExtension) {
    extensions.push(childExtension);
  }
  const telemetry = startChildTelemetry(context, {
    kind,
    tools: role.tools,
    toolCallId,
    queuedAt,
  });
  try {
    const result = await executeChild(request, extensions, (event) =>
      telemetry?.observe(event, signal.aborted),
    );
    telemetry?.finish(result.outcome);
    return result;
  } catch (error) {
    telemetry?.finish(signal.aborted ? 'cancelled' : 'error');
    throw error;
  }
}
