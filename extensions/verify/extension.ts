import { warn } from '@devastion/lib/diagnostics';
import { runCommand } from '@devastion/lib/execution';
import { isFileMutationTool } from '@devastion/lib/files';
import {
  sessionSecretMask,
  installWorkspaceTrust,
  isTrustedWorkspace,
} from '@devastion/lib/permissions';
import type { Sandbox } from '@devastion/lib/permissions';
import {
  cancelOnInterrupt,
  chooseOptionIndex,
  sanitizeTerminalText,
  openPageBrowser,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { startVerification } from '@devastion/telemetry';
import type { Stage, ValidationCheck } from './stages.ts';
import { projectCommands, validationCommands } from './discover-checks.ts';
import type { Run } from './discover-checks.ts';
import {
  verificationEvidence,
  evidenceEntry,
  staleEvidence,
  failureExcerpt,
  fixPrompt,
} from './evidence.ts';
import type { CheckResult } from './evidence.ts';

export { validationCommands, failureExcerpt };

const maxRetries = 2;

const edited = new WeakSet<ExtensionContext['sessionManager']>();
const verified = new WeakSet<ExtensionContext['sessionManager']>();

export function markEdited(context: ExtensionContext) {
  edited.add(context.sessionManager);
}

export function trackEdits(pi: ExtensionAPI, parent?: ExtensionContext) {
  pi.on('tool_result', (event, ctx) => {
    if (!event.isError && isFileMutationTool(event.toolName)) {
      markEdited(parent ?? ctx);
    }
  });
}

async function runChecks(
  ctx: ExtensionContext,
  commands: ReadonlyArray<ValidationCheck>,
  controller: AbortController,
  run: Run,
  mask: (text: string) => string,
) {
  const { signal } = controller;
  const results: Array<CheckResult> = [];
  const off = cancelOnInterrupt(ctx.ui, controller);
  try {
    for (const check of commands) {
      const { command } = check;
      signal.throwIfAborted();
      ctx.ui.setStatus('verify', command + ' (Esc to cancel)');
      const started = performance.now();
      const finish = startVerification(ctx, started);
      let result: Awaited<ReturnType<Run>>;
      try {
        result = await run(command);
      } catch (error) {
        finish?.(signal.aborted ? 'cancelled' : 'error');
        throw error;
      }
      const durationMs = Math.round(performance.now() - started);
      finish?.(result.code === 0 ? 'success' : 'error');
      results.push({
        command,
        code: result.code,
        durationMs,
        failure:
          result.code === 0
            ? ''
            : failureExcerpt(mask(sanitizeTerminalText(result.output))),
      });
    }
  } finally {
    off();
    ctx.ui.setStatus('verify', undefined);
  }
  return results;
}

export default function verify(
  pi: ExtensionAPI,
  sandbox?: Sandbox,
  { beforeFinish = [] }: { beforeFinish?: ReadonlyArray<Stage> } = {},
  sessionLimitReached: (context: ExtensionContext) => boolean = () => false,
) {
  let active: AbortController | undefined;
  pi.on('session_shutdown', () => active?.abort());
  installWorkspaceTrust(pi);
  let retries = 0;
  trackEdits(pi);
  pi.on('agent_settled', (_event, ctx) => {
    retries = 0;
    if (!verified.has(ctx.sessionManager)) {
      edited.delete(ctx.sessionManager);
    }
  });
  pi.on('agent_before_settle', async (event, ctx) => {
    const manager = ctx.sessionManager;
    if (
      event.outcome !== 'completed' ||
      event.continue ||
      active ||
      !edited.has(manager)
    ) {
      return undefined;
    }
    edited.delete(manager);
    const hadEvidence = verified.has(manager);
    if (sessionLimitReached(ctx)) {
      return verified.delete(manager)
        ? { ...staleEvidence(event), continue: false }
        : undefined;
    }
    if (!beforeFinish.length || !isTrustedWorkspace(ctx)) {
      if (hadEvidence) {
        verified.delete(manager);
        return staleEvidence(event);
      }
      return undefined;
    }

    const controller = new AbortController();
    active = controller;
    const shell = sandbox?.shell(ctx);
    const run = (command: string) =>
      runCommand(command, ctx.cwd, controller.signal, shell);
    const mask = sessionSecretMask(pi.events).mask;
    try {
      const commands = (await projectCommands(run)).filter(({ stage }) =>
        beforeFinish.includes(stage),
      );
      const results = await runChecks(ctx, commands, controller, run, mask);
      if (!results.length) {
        if (hadEvidence) {
          verified.delete(manager);
          return staleEvidence(event);
        }
        return undefined;
      }
      const evidence = verificationEvidence(results);
      const failed = results.filter(({ code }) => code !== 0);
      verified.add(manager);
      if (!failed.length) {
        return {
          entries: [...event.entries, evidenceEntry(evidence)],
          continue: true,
        };
      }
      if (retries === maxRetries) {
        warn(
          ctx,
          `These checks still fail after ${maxRetries} attempts to fix them: ${failed.map(({ command }) => command).join(', ')}.`,
        );
        return {
          entries: [
            ...event.entries,
            evidenceEntry(
              `${evidence}\n\nChecks still fail after ${maxRetries} repair attempts. Do not claim they passed.`,
            ),
          ],
          continue: false,
        };
      }
      retries++;
      return {
        entries: [
          ...event.entries,
          evidenceEntry(
            `${evidence}\n\n${fixPrompt(results)}\n\nIf a failure has nothing to do with your changes, leave it and say so.`,
          ),
        ],
        continue: true,
      };
    } catch (error) {
      warn(
        ctx,
        controller.signal.aborted
          ? 'Checks cancelled.'
          : 'Checks did not run. ' + mask(sanitizeTerminalText(String(error))),
      );
      if (hadEvidence) {
        verified.delete(manager);
        return {
          ...staleEvidence(event),
          continue: !controller.signal.aborted,
        };
      }
      return undefined;
    } finally {
      active = undefined;
    }
  });
  pi.registerCommand('verify', {
    description: 'Review and run project validation commands',
    async handler(_, ctx) {
      if (
        ctx.mode !== 'tui' ||
        !ctx.hasUI ||
        !isTrustedWorkspace(ctx) ||
        !ctx.isIdle() ||
        active
      ) {
        ctx.ui.notify(
          'Verification requires an idle, trusted project in an interactive terminal.',
          'warning',
        );
        return;
      }
      const controller = new AbortController();
      active = controller;
      const { signal } = controller;
      const shell = sandbox?.shell(ctx);
      const run = (command: string) =>
        runCommand(command, ctx.cwd, signal, shell);
      const mask = sessionSecretMask(pi.events).mask;
      try {
        const commands = await projectCommands(run);
        if (!commands.length) {
          ctx.ui.notify('No supported checks found in this directory.', 'info');
          return;
        }
        let lastResults: ReadonlyArray<CheckResult> | undefined;
        while (!signal.aborted) {
          const index = await chooseOptionIndex(
            ctx,
            'Verify project',
            ['Run all', ...commands.map(({ command }) => command)],
            signal,
          );
          if (index === undefined) {
            if (lastResults?.length) {
              pi.sendMessage(
                {
                  customType: 'agent:verification',
                  content: verificationEvidence(lastResults),
                  display: true,
                },
                { triggerTurn: false },
              );
              verified.add(ctx.sessionManager);
              edited.delete(ctx.sessionManager);
            }
            return;
          }
          const selected =
            index === 0 ? commands : commands.slice(index - 1, index);
          if (
            !(await ctx.ui.confirm(
              'Run these commands?',
              selected.map(({ command }) => command).join('\n'),
              {
                signal,
              },
            ))
          ) {
            continue;
          }
          if (!isTrustedWorkspace(ctx) || !ctx.isIdle()) {
            return;
          }
          const results = await runChecks(ctx, selected, controller, run, mask);
          lastResults = results;
          let fix = false;
          await openPageBrowser(ctx, (browser) => ({
            title: 'Verification results',
            text: results
              .map(
                (r) =>
                  `${r.command}  ·  exit ${r.code ?? 'unknown'}  ·  ${r.durationMs} ms\n${r.failure}`,
              )
              .join('\n'),
            actions: [
              ...(results.some(({ code }) => code !== 0)
                ? [
                    {
                      label: 'Fix this',
                      run: () => {
                        fix = true;
                        browser.close();
                      },
                    },
                  ]
                : []),
              { label: 'Back', run: () => browser.close() },
            ],
          }));
          if (fix) {
            const draft = ctx.ui.getEditorText().trimEnd();
            ctx.ui.setEditorText(
              (draft ? `${draft}\n\n` : '') + fixPrompt(results),
            );
            return;
          }
        }
      } catch (error) {
        ctx.ui.notify(
          signal.aborted
            ? 'Verification cancelled.'
            : mask(sanitizeTerminalText(String(error))),
          signal.aborted ? 'info' : 'error',
        );
      } finally {
        active = undefined;
      }
    },
  });
}
