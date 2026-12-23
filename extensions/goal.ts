import {
  errorMessage,
  installWorkspaceTrust,
  isSshRouted,
  isTrustedWorkspace,
  sessionCost,
  sessionMask,
  warn,
} from '@devastion/lib';
import type { ChildRequest, ChildResult, ChildRole } from '@devastion/lib';
import {
  cancelOnInterrupt,
  cleanText,
  displayLabel,
  openSkillBrowser,
  queueUserDialog,
} from '@devastion/lib/ui';
import { parseArgs } from '@earendil-works/pi-coding-agent';
import type {
  AgentBeforeSettleEvent,
  AgentBeforeSettleEventResult,
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

const key = 'goal';
const maxStaleRounds = 2;
const maxEvidence = 500;

const writer: ChildRole = {
  name: 'goal',
  model: undefined,
  tools: ['read', 'grep', 'find', 'ls'],
  prompt: [
    'Write acceptance criteria for the goal in your task. Do not work on the goal.',
    'Look at the project first, so that the criteria name real files, commands and behaviors.',
    'Write 3 to 7 criteria. Someone who did not do the work must be able to check each one with a command or by reading the result.',
    'Cover the outcome, the failure cases that matter and the existing project checks. Do not add scope or prescribe an implementation.',
    'Return only the criteria, one per line, each starting with "- ".',
  ].join(' '),
};

/** What the verifier says about one criterion. */
export interface Verdict {
  readonly result: 'pass' | 'fail' | 'unverified';
  readonly evidence: string;
}

interface Goal {
  readonly outcome: string;
  readonly criteria: ReadonlyArray<string>;
  readonly initialCost: number;
  rounds: number;
  bestPassed: number;
  staleRounds: number;
  /** Time in finished runs. The time between runs does not count. */
  spentMs: number;
  runStartedAt: number | undefined;
}

/** What the extension needs from the subagents. */
export interface GoalChildren {
  run(
    request: ChildRequest,
    canWrite: boolean,
  ): Promise<Pick<ChildResult, 'text' | 'outcome'>>;
  verifier(
    context: ExtensionContext,
  ): Promise<(ChildRole & { readonly canWrite: boolean }) | undefined>;
}

/** Limits that end a goal before every criterion passes. */
export interface GoalLimits {
  readonly rounds?: number;
  readonly minutes?: number;
  readonly costLimit?: number | null;
}

/** Reads one criterion per line and drops list markers. */
export function parseCriteria(text: string): Array<string> {
  return cleanText(text)
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^(?:[-*•]|\d+[.)])\s+/u, '')
        .replace(/^\[[ x]\]\s+/iu, '')
        .trim(),
    )
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/** Reads the verdict lines that end a verifier's report. */
export function parseVerdicts(
  text: string,
  count: number,
): Array<Verdict> | undefined {
  const verdicts = new Map<number, Verdict>();
  const lines = cleanText(text).matchAll(
    /^[ \t>*-]*(\d+)[ \t*]*[:.)][ \t*]*(pass|fail|unverified)\b[ \t*:–—-]*(.*)$/gimu,
  );
  for (const [, id, result, evidence = ''] of lines) {
    const kind = result?.toLowerCase();
    if (kind === 'pass' || kind === 'fail' || kind === 'unverified') {
      verdicts.set(Number(id), {
        result: kind,
        evidence: evidence.trim().slice(0, maxEvidence),
      });
    }
  }
  if (!verdicts.size) {
    return undefined;
  }
  return Array.from(
    { length: count },
    (_, index) =>
      verdicts.get(index + 1) ?? {
        result: 'unverified',
        evidence: 'The verifier did not report on this.',
      },
  );
}

function numbered(lines: ReadonlyArray<string>): string {
  return lines.map((line, index) => `${index + 1}. ${line}`).join('\n');
}

function goalPrompt({ outcome, criteria }: Goal): string {
  return `Work on this goal until every acceptance criterion is met:

${outcome}

Acceptance criteria:
${numbered(criteria)}

When you finish, an independent verifier checks each criterion, and you continue if one is not met. Finish only when you believe all of them are met and no background job that matters still runs. Do not weaken tests or checks to pass.`;
}

function verifierTask({ outcome, criteria }: Goal): string {
  return `Check whether the current workspace meets this goal. Someone else did the work, so check each criterion yourself and do not rely on claims. Do not change project files.

Goal:
${outcome}

Acceptance criteria:
${numbered(criteria)}

End your report with one line per criterion, in this form:
1: pass - the command or location and what you observed
2: fail - the command or location, what you observed and what is missing
3: unverified - what stopped you`;
}

/** Works on a goal in rounds until an independent verifier accepts it. */
export default function goalExtension(
  pi: ExtensionAPI,
  children: GoalChildren,
  { rounds = 5, minutes = 60, costLimit = null }: GoalLimits = {},
): void {
  installWorkspaceTrust(pi);
  const includeContextFiles =
    parseArgs(process.argv.slice(2)).noContextFiles !== true;
  const mask = (text: string) => sessionMask(pi.events).mask(text);
  let goal: Goal | undefined;
  let active: AbortController | undefined;

  function showStatus(context: ExtensionContext) {
    context.ui.setStatus(
      key,
      goal ? `Goal ${goal.rounds}/${rounds}` : undefined,
    );
  }

  function end(context: ExtensionContext) {
    goal = undefined;
    active?.abort();
    showStatus(context);
  }

  function reachedLimit(
    current: Goal,
    context: ExtensionContext,
  ): string | undefined {
    const running =
      current.runStartedAt === undefined
        ? 0
        : Date.now() - current.runStartedAt;
    if (current.spentMs + running >= minutes * 60_000) {
      return `The goal reached its limit of ${minutes} minutes.`;
    }
    const cost =
      sessionCost(context.sessionManager.getEntries()) - current.initialCost;
    return costLimit !== null && cost >= costLimit
      ? `The goal has cost $${cost.toFixed(2)} and reached its $${costLimit} limit.`
      : undefined;
  }

  /** Runs a child that Esc or the end of the session cancels. */
  async function runChild(
    context: ExtensionContext,
    status: string,
    role: ChildRole & { readonly canWrite?: boolean },
    task: string,
  ): Promise<string> {
    const controller = new AbortController();
    active = controller;
    context.ui.setStatus(key, `${status} (Esc to cancel)`);
    const release = cancelOnInterrupt(context.ui, controller);
    try {
      const { text, outcome } = await children.run(
        {
          pi,
          context,
          role,
          task,
          kind: 'subagent',
          includeContextFiles,
          signal: controller.signal,
        },
        role.canWrite === true,
      );
      if (outcome !== 'success') {
        throw new Error(`The ${role.name} reply was incomplete (${outcome}).`);
      }
      return text;
    } catch (error) {
      throw controller.signal.aborted ? new Error('Cancelled.') : error;
    } finally {
      release();
      active = undefined;
      showStatus(context);
    }
  }

  async function check(
    current: Goal,
    context: ExtensionContext,
  ): Promise<ReadonlyArray<Verdict>> {
    const role = await children.verifier(context);
    if (!role) {
      throw new Error('The verifier role is unavailable.');
    }
    const verdicts = parseVerdicts(
      await runChild(
        context,
        `Checking goal ${current.rounds + 1}/${rounds}…`,
        role,
        verifierTask(current),
      ),
      current.criteria.length,
    );
    if (!verdicts) {
      throw new Error('The verifier reported no verdicts.');
    }
    return verdicts;
  }

  /** Records a round and decides why the goal ends, if it does. */
  function endReason(
    current: Goal,
    passed: number,
    context: ExtensionContext,
  ): string | undefined {
    current.rounds++;
    current.staleRounds =
      passed > current.bestPassed ? 0 : current.staleRounds + 1;
    current.bestPassed = Math.max(passed, current.bestPassed);
    if (current.staleRounds >= maxStaleRounds) {
      return `The last ${maxStaleRounds} rounds made no progress.`;
    }
    if (current.rounds >= rounds) {
      return `The goal reached its limit of ${rounds} rounds.`;
    }
    return reachedLimit(current, context);
  }

  async function settle(
    event: AgentBeforeSettleEvent,
    context: ExtensionContext,
  ): Promise<AgentBeforeSettleEventResult | undefined> {
    const current = goal;
    if (
      !current ||
      active ||
      event.outcome !== 'completed' ||
      event.continue ||
      !isTrustedWorkspace(context)
    ) {
      return undefined;
    }
    let verdicts: ReadonlyArray<Verdict>;
    try {
      verdicts = await check(current, context);
    } catch (error) {
      if (goal === current) {
        warn(
          context,
          `The goal was not checked. ${mask(cleanText(errorMessage(error)))} Send a message to continue, or stop the goal with /goal.`,
        );
      }
      return undefined;
    }
    // The session can end while the verifier runs.
    if (goal !== current) {
      return undefined;
    }
    const passed = verdicts.filter(({ result }) => result === 'pass').length;
    const report = verdicts
      .map(
        ({ result, evidence }, index) =>
          `${index + 1}. ${current.criteria[index] ?? ''}\n   ${result}${evidence ? `: ${evidence}` : ''}`,
      )
      .join('\n');
    const say = (text: string) => ({
      entries: [
        ...event.entries,
        {
          type: 'custom_message' as const,
          customType: 'agent:goal',
          content: mask(`${text}\n\n${report}`),
          display: true,
        },
      ],
    });
    const isMet = passed === verdicts.length;
    const reason = endReason(current, passed, context);
    if (isMet) {
      end(context);
      return say('Goal met. An independent verifier accepted every criterion.');
    }
    const score = `${passed} of ${verdicts.length} criteria pass.`;
    if (reason) {
      end(context);
      warn(context, `Goal stopped. ${reason} ${score}`);
      return say(`Goal stopped before it was met. ${reason} ${score}`);
    }
    showStatus(context);
    return {
      ...say(
        `An independent verifier checked the goal. ${score} Continue with the rest. If a criterion can't be met, explain why instead of working around it.`,
      ),
      continue: true,
    };
  }

  pi.on('agent_start', () => {
    if (goal) {
      goal.runStartedAt ??= Date.now();
    }
  });
  pi.on('agent_settled', () => {
    if (goal?.runStartedAt !== undefined) {
      goal.spentMs += Date.now() - goal.runStartedAt;
      goal.runStartedAt = undefined;
    }
  });
  // Every tool has finished here, so stopping does not interrupt an edit.
  pi.on('turn_end', (event, context) => {
    const isLast =
      !event.continue &&
      event.toolResults.length === 0 &&
      !context.hasPendingMessages();
    if (!goal || isLast || event.outcome === 'aborted') {
      return;
    }
    const reason = reachedLimit(goal, context);
    if (reason) {
      end(context);
      context.abort();
      warn(context, `Goal stopped. ${reason}`);
    }
  });
  pi.on('agent_before_settle', settle);
  // Another branch can hold other work, so the goal does not follow there.
  pi.on('session_tree', (_event, context) => {
    if (goal) {
      end(context);
      context.ui.notify('The goal stopped because the branch changed.', 'info');
    }
  });
  pi.on('session_shutdown', (_event, context) => end(context));

  async function show(current: Goal, context: ExtensionContext) {
    await openSkillBrowser(context, (browser) => ({
      title: 'Goal',
      text: mask(
        `${current.outcome}\n\n${numbered(current.criteria)}\n\nChecked ${current.rounds} of at most ${rounds} times.`,
      ),
      actions: [
        { label: 'Keep going', run: () => browser.close() },
        {
          label: 'Stop goal',
          run() {
            if (goal === current) {
              end(context);
            }
            browser.close();
          },
        },
      ],
    }));
  }

  pi.registerCommand('goal', {
    description: 'Work on a goal until an independent verifier accepts it',
    async handler(args, context) {
      const { ui } = context;
      if (context.mode !== 'tui' || !context.hasUI) {
        ui.notify('/goal requires an interactive terminal.', 'warning');
        return;
      }
      const outcome = cleanText(args).trim();
      if (goal) {
        if (outcome) {
          ui.notify('A goal is active. Stop it with /goal first.', 'warning');
        } else {
          await show(goal, context);
        }
        return;
      }
      if (!outcome) {
        ui.notify('Usage: /goal <outcome>', 'warning');
        return;
      }
      if (
        active ||
        !context.isIdle() ||
        !isTrustedWorkspace(context) ||
        isSshRouted(pi.events)
      ) {
        ui.notify(
          'A goal needs an idle session in a trusted local project.',
          'warning',
        );
        return;
      }
      try {
        const draft = await runChild(
          context,
          'Drafting acceptance criteria…',
          writer,
          `Goal:\n${outcome}`,
        );
        const edited = await queueUserDialog(context, () =>
          ui.editor(
            `Acceptance criteria for "${displayLabel(outcome).slice(0, 80)}", one per line`,
            parseCriteria(mask(draft)).join('\n'),
          ),
        );
        const criteria = parseCriteria(edited ?? '');
        if (!criteria.length || !context.isIdle()) {
          ui.notify('No goal started.', 'info');
          return;
        }
        goal = {
          outcome,
          criteria,
          initialCost: sessionCost(context.sessionManager.getEntries()),
          rounds: 0,
          bestPassed: -1,
          staleRounds: 0,
          spentMs: 0,
          runStartedAt: undefined,
        };
        showStatus(context);
        pi.sendUserMessage(goalPrompt(goal));
      } catch (error) {
        ui.notify(
          `No goal started. ${mask(cleanText(errorMessage(error)))}`,
          'warning',
        );
      }
    },
  });
}
