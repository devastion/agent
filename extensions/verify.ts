import {
  isRecord,
  runCommand,
  sessionMask,
  installWorkspaceTrust,
  isFileMutation,
  isTrustedWorkspace,
  warn,
} from '@devastion/lib';
import type { Sandbox } from '@devastion/lib';
import {
  cancelOnInterrupt,
  choose,
  cleanText,
  openSkillBrowser,
} from '@devastion/lib/ui';
import type {
  AgentBeforeSettleEvent,
  ExtensionAPI,
  ExtensionContext,
  SessionBoundaryDraft,
} from '@earendil-works/pi-coding-agent';
import { startVerification } from '@devastion/telemetry';
import { stages } from './validation.ts';
import type { Stage, ValidationCheck } from './validation.ts';

const files = [
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'vite.config.ts',
  'Cargo.toml',
  'go.mod',
  'pytest.ini',
  'pyproject.toml',
];
const maxRetries = 2;

const edited = new WeakSet<ExtensionContext['sessionManager']>();
const verified = new WeakSet<ExtensionContext['sessionManager']>();

/** Notes that a session edited files. A subagent's edits count for its parent. */
export function trackEdits(pi: ExtensionAPI, parent?: ExtensionContext) {
  pi.on('tool_result', (event, ctx) => {
    if (!event.isError && isFileMutation(event.toolName)) {
      edited.add((parent ?? ctx).sessionManager);
    }
  });
}

export function validationCommands(
  present: Set<string>,
  pkg: unknown,
  config: string,
) {
  const scripts =
    isRecord(pkg) && isRecord(pkg['scripts']) ? pkg['scripts'] : {};
  const vitePlus = /from\s+['"]vite-plus['"]/u.test(config);
  // Inspect the tasks block without evaluating project code.
  const tasks = /^([ \t]*)tasks:\s*\{([\s\S]*?)^\1\}/mu.exec(config)?.[2] ?? '';
  const runner = vitePlus
    ? 'vp'
    : present.has('pnpm-lock.yaml')
      ? 'pnpm'
      : present.has('yarn.lock')
        ? 'yarn'
        : present.has('bun.lock')
          ? 'bun'
          : 'npm';
  const commands = stages
    .values()
    .filter(
      (stage) =>
        Object.hasOwn(scripts, stage) ||
        (vitePlus &&
          new RegExp(`^\\s*['"]?${stage}['"]?\\s*:`, 'mu').test(tasks)),
    )
    .map((stage) => ({ stage, command: `${runner} run ${stage}` }))
    .toArray();
  if (present.has('Cargo.toml')) {
    commands.push(
      { stage: 'check', command: 'cargo check' },
      { stage: 'test', command: 'cargo test' },
    );
  }
  if (present.has('go.mod')) {
    commands.push({ stage: 'test', command: 'go test ./...' });
  }
  if (present.has('pytest.ini') || present.has('pyproject.toml')) {
    commands.push({ stage: 'test', command: 'python3 -m pytest' });
  }
  return commands;
}

type CheckResult = {
  readonly command: string;
  readonly code: number | null;
  readonly durationMs: number;
  readonly failure: string;
};

const failureOutputLimit = 3000;
const diagnosticLine =
  /\b(?:FAIL(?:ED)?|AssertionError|Traceback|error TS\d+)\b|(?:panic:|Error:)|expected .+? to be/iu;

export function failureExcerpt(text: string): string {
  if (text.length <= failureOutputLimit) {
    return text;
  }
  const marker = '[intermediate output omitted]';
  const tailLimit = failureOutputLimit - marker.length - 1;
  const lines = text.split(/\r?\n/u);
  const index = lines.findIndex((line) => diagnosticLine.test(line));
  if (index < 0) {
    return `${marker}\n${text.slice(-tailLimit)}`;
  }
  const first = lines
    .slice(Math.max(0, index - 2), Math.min(lines.length, index + 6))
    .join('\n')
    .slice(0, 1900);
  const tail = text.slice(
    -(failureOutputLimit - first.length - marker.length - 2),
  );
  return `${first}\n${marker}\n${tail}`;
}

function verificationEvidence(results: ReadonlyArray<CheckResult>): string {
  const checks = results.map(({ command, code, durationMs }) => {
    const status =
      code === 0
        ? 'passed (exit 0)'
        : code === null
          ? 'did not finish'
          : `failed (exit ${code})`;
    return `- ${command}: ${status} · ${durationMs} ms`;
  });
  return [
    'Treat these results as applying only to the workspace state at the time these commands ran.',
    ...checks,
  ].join('\n');
}

function evidenceEntry(content: string) {
  return {
    type: 'custom_message' as const,
    customType: 'agent:verification',
    content,
    display: true,
  };
}

function staleEvidence(event: Pick<AgentBeforeSettleEvent, 'entries'>): {
  entries: Array<SessionBoundaryDraft>;
  continue: true;
} {
  return {
    entries: [
      ...event.entries,
      evidenceEntry(
        'Verification evidence is stale after later file edits. Rerun the relevant checks before relying on earlier results.',
      ),
    ],
    continue: true,
  };
}

/** Adds bounded failure details and a repair instruction to the check summary. */
function fixPrompt(results: ReadonlyArray<CheckResult>): string {
  const sections = results
    .values()
    .filter(({ code }) => code !== 0)
    .map(({ command, code, failure }) => {
      const longest = Math.max(
        2,
        ...Array.from(failure.matchAll(/`+/gu), ([run]) => run.length),
      );
      const fence = '`'.repeat(longest + 1);
      const status =
        code === null ? 'did not finish' : `failed with exit code ${code}`;
      return `\`${command}\` ${status}:\n\n${fence}text\n${failure.trim() || '(no output)'}\n${fence}`;
    })
    .toArray();
  return [
    'Find the cause of these failed checks and fix it.',
    ...sections,
  ].join('\n\n');
}

type Run = (command: string) => ReturnType<typeof runCommand>;

/** Lists the checks a project defines, without running them. */
async function projectCommands(run: Run) {
  const names = await run(
    `for f in ${files.join(' ')}; do if test -f "$f"; then echo "$f"; fi; done`,
  );
  const present = new Set(names.output.split('\n'));
  const read = async (name: string) =>
    present.has(name) ? (await run('cat ' + name)).output : '';
  const manifest = await read('package.json');
  return validationCommands(
    present,
    manifest ? JSON.parse(manifest) : {},
    await read('vite.config.ts'),
  );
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
            : failureExcerpt(mask(cleanText(result.output))),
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
    const mask = sessionMask(pi.events).mask;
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
          : 'Checks did not run. ' + mask(cleanText(String(error))),
      );
      if (hadEvidence && !controller.signal.aborted) {
        verified.delete(manager);
        return staleEvidence(event);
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
      const mask = sessionMask(pi.events).mask;
      try {
        const commands = await projectCommands(run);
        if (!commands.length) {
          ctx.ui.notify('No supported checks found in this directory.', 'info');
          return;
        }
        let lastResults: ReadonlyArray<CheckResult> | undefined;
        while (!signal.aborted) {
          const index = await choose(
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
          await openSkillBrowser(ctx, (browser) => ({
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
            : mask(cleanText(String(error))),
          signal.aborted ? 'info' : 'error',
        );
      } finally {
        active = undefined;
      }
    },
  });
}
