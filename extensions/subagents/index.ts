import {
  getAgentDir,
  parseArgs,
  ProjectTrustStore,
  truncateTail,
} from '@earendil-works/pi-coding-agent';
import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Sandbox } from '../sandbox/runtime.ts';
import { startSubagentTelemetry } from '../telemetry/index.ts';
import { resolveModel, runChild } from './child.ts';
import { discoverRoles } from './roles.ts';

type SubagentOptions = {
  rolesDir?: string | null;
  taskLimit?: number;
  parallelLimit?: number;
};

type TaskStatus = {
  agent: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  tool?: string;
  output?: string;
};

// Pi keeps trust decisions for each workspace across runtime replacements.
const projectApprovals = new Map<string, boolean>();

function bounded(text: string): string {
  const output = truncateTail(text, { maxBytes: 16_384, maxLines: 500 });
  return output.truncated
    ? `[Output truncated]\n${output.content}`
    : output.content;
}

function taskResult(
  statuses: Array<TaskStatus>,
  includeOutput: boolean,
): AgentToolResult<Array<TaskStatus>> {
  const text = statuses.map(({ agent, status, tool, output }, index) => {
    const label = `${index + 1}. ${agent} (${status}${tool ? `, ${tool}` : ''})`;
    return includeOutput && output ? `${label}\n${output}` : label;
  });
  return {
    content: [{ type: 'text', text: text.join(includeOutput ? '\n\n' : '\n') }],
    details: statuses.slice(),
  };
}

export default function subagents(
  pi: ExtensionAPI,
  sandbox?: Sandbox,
  { rolesDir, taskLimit = 8, parallelLimit = 4 }: SubagentOptions = {},
) {
  const parameters = Type.Object({
    tasks: Type.Optional(
      Type.Array(
        Type.Object({
          agent: Type.String({ minLength: 1 }),
          task: Type.String({ minLength: 1 }),
        }),
        { minItems: 1, maxItems: taskLimit },
      ),
    ),
  });
  const {
    tools,
    noTools,
    noBuiltinTools,
    excludeTools,
    noContextFiles,
    projectTrustOverride,
  } = parseArgs(process.argv.slice(2));
  const deniedTools = (excludeTools ?? []).map(
    (pattern) =>
      new RegExp(
        `^${pattern
          .split('*')
          .map((part) => RegExp.escape(part))
          .join('.*')}$`,
        'u',
      ),
  );
  const mask = (text: string) => sandbox?.redactor.mask(text) ?? text;
  const shutdown = new AbortController();
  let sawTrustEvent = false;
  pi.on('project_trust', () => {
    sawTrustEvent = true;
    return { trusted: 'undecided' };
  });
  pi.on('session_start', (_event, context: ExtensionContext) => {
    const { cwd } = context;
    if (!projectApprovals.has(cwd)) {
      // Pi can report implicit trust and even save it during a later reload.
      // Record the decision at the first session start for this workspace.
      projectApprovals.set(
        cwd,
        context.isProjectTrusted() &&
          (sawTrustEvent ||
            projectTrustOverride === true ||
            new ProjectTrustStore(getAgentDir()).get(cwd) === true),
      );
    }
  });
  pi.on('session_shutdown', () => shutdown.abort());

  pi.registerTool({
    name: 'subagent',
    label: 'Subagent',
    description: `Delegate tasks to named local pi roles with fresh conversations. Omit tasks to list roles. Supply up to ${taskLimit} tasks, and include all context each child needs in its task.`,
    parameters,
    executionMode: 'sequential',
    async execute(id, args, parentSignal, onUpdate, context) {
      if (
        args.tasks !== undefined &&
        (args.tasks.length < 1 || args.tasks.length > taskLimit)
      ) {
        throw new Error(
          `A subagent batch must contain between 1 and ${taskLimit} tasks.`,
        );
      }
      const upstream = [parentSignal, context.signal].filter(
        (signal) => signal !== undefined,
      );
      const signal = AbortSignal.any([shutdown.signal, ...upstream]);
      const agentDir = getAgentDir();
      const trusted =
        context.isProjectTrusted() &&
        projectApprovals.get(context.cwd) === true;
      // Pi resolves globs and +/- modifiers. Without a selection, roles
      // retain their own defaults, including grep, find, and ls.
      const settings = pi.getSettings();
      const selected =
        tools || noTools || noBuiltinTools || settings.defaultTools
          ? new Set(pi.getActiveTools())
          : undefined;
      const { roles, diagnostics } = await discoverRoles(
        agentDir,
        context.cwd,
        trusted,
        (name) =>
          (!selected || selected.has(name)) &&
          !deniedTools.some((pattern) => pattern.test(name)),
        rolesDir,
      );
      const diagnosticsText = diagnostics.length
        ? `\n\n${diagnostics.join('\n')}`
        : '';
      if (args.tasks === undefined) {
        const available = [...roles.values()].flatMap((role) =>
          role
            ? [
                `- ${role.name} (${role.tools.join(', ') || 'no tools'}): ${role.description}`,
              ]
            : [],
        );
        const listing = available.length
          ? available.join('\n')
          : 'No roles found. Add a Markdown role to the agents directory in your pi configuration.';
        return {
          content: [
            { type: 'text', text: bounded(mask(listing + diagnosticsText)) },
          ],
          details: [],
        };
      }

      const tasks = args.tasks.map(({ agent, task }) => {
        const role = roles.get(agent);
        if (!role) {
          throw new Error(
            bounded(
              mask(
                `Role "${agent}" is unavailable. Call subagent without tasks to list roles.${diagnosticsText}`,
              ),
            ),
          );
        }
        const prompt = task.trim();
        if (!prompt) {
          throw new Error(`Task for "${agent}" must contain text.`);
        }
        return { role, prompt, model: resolveModel(role, context) };
      });

      const statuses = tasks.map(({ role }): TaskStatus => ({
        agent: role.name,
        status: 'queued',
      }));
      const blockImages = settings.images?.blockImages ?? false;
      const result = (includeOutput: boolean) => {
        const value = taskResult(statuses, includeOutput);
        return sandbox?.redactor.data(value) ?? value;
      };
      const update = () => onUpdate?.(result(false));
      const queue = tasks.entries();
      const work = async () => {
        for (const [index, { role, prompt, model }] of queue) {
          if (signal.aborted) {
            statuses[index] = { agent: role.name, status: 'cancelled' };
            continue;
          }
          statuses[index] = { agent: role.name, status: 'running' };
          update();
          const telemetry = startSubagentTelemetry(context, id);
          try {
            const output = await runChild(
              role,
              prompt,
              model,
              context,
              agentDir,
              trusted && !noContextFiles,
              blockImages,
              signal,
              (tool) => {
                statuses[index] = { agent: role.name, status: 'running', tool };
                update();
              },
              telemetry,
              sandbox,
            );
            statuses[index] = {
              agent: role.name,
              status: 'completed',
              output: bounded(mask(output)),
            };
            telemetry?.finish();
          } catch (error) {
            telemetry?.finish(signal.aborted ? 'cancelled' : 'error');
            statuses[index] = signal.aborted
              ? { agent: role.name, status: 'cancelled' }
              : {
                  agent: role.name,
                  status: 'failed',
                  output: bounded(
                    mask(
                      error instanceof Error ? error.message : String(error),
                    ),
                  ),
                };
          }
          update();
        }
      };

      const limit = tasks.some(({ role }) => role.canWrite) ? 1 : parallelLimit;
      await Promise.all(
        Array.from({ length: Math.min(limit, tasks.length) }, work),
      );
      return result(true);
    },
  });
}
