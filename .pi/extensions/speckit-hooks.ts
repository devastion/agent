import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
  InputEvent,
  InputEventResult,
} from '@earendil-works/pi-coding-agent';
import { stripFrontmatter } from '@earendil-works/pi-coding-agent';
import type { Static } from 'typebox';
import { Type } from 'typebox';
import { Check, Errors } from 'typebox/value';
import { parse } from 'yaml';

const COMMAND_SOURCE = '^[a-z0-9][a-z0-9.-]*$';

const HookEntry = Type.Object({
  extension: Type.String(),
  command: Type.String({ pattern: COMMAND_SOURCE }),
  enabled: Type.Optional(Type.Boolean()),
  optional: Type.Optional(Type.Boolean()),
  priority: Type.Optional(Type.Integer({ minimum: 1 })),
  prompt: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  condition: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const HooksFile = Type.Object({
  hooks: Type.Optional(Type.Record(Type.String(), Type.Array(HookEntry))),
});

export type Hook = {
  extension: string;
  command: string;
  enabled: boolean;
  optional: boolean;
  priority: number;
  prompt: string | undefined;
  description: string | undefined;
  condition: string | undefined;
};

export type HookConfig = Map<string, Array<Hook>>;

export type Step = {
  command: string;
  hook: string | undefined;
  body: string;
};

export type RunnerContext = {
  cwd: string;
  hasUI: boolean;
  ui: Pick<ExtensionContext['ui'], 'confirm' | 'notify'>;
};

type PendingOptional = {
  event: string;
  hooks: Array<Hook>;
  args: string;
};

const INPUT_PATTERN = /^\/(speckit\.[a-z0-9.-]+)(?:\s+([\s\S]*))?$/;
const DEFAULT_PRIORITY = 10;

function hookReferences(text: string): Array<string> {
  return [...text.matchAll(/hooks\.((?:before|after)_[a-z_]+)/g)].flatMap(
    (match) => (match[1] === undefined ? [] : [match[1]]),
  );
}

export function stripHookSections(markdown: string): {
  body: string;
  events: Array<string>;
} {
  const lines = markdown.split('\n');
  const fenced = fencedLines(lines);
  const headings = lines.flatMap((line, index) => {
    const level = fenced.has(index)
      ? undefined
      : /^(#{1,6})\s/.exec(line)?.[1]?.length;
    return level === undefined ? [] : [{ index, level }];
  });
  const removed = new Set<number>();
  const events = new Set<string>();

  for (const [position, heading] of headings.entries()) {
    const ownEnd = headings[position + 1]?.index ?? lines.length;
    const ownBody = lines
      .slice(heading.index + 1, ownEnd)
      .filter((_, offset) => !fenced.has(heading.index + 1 + offset))
      .join('\n');
    const refs = hookReferences(ownBody);
    if (refs.length === 0) {
      continue;
    }
    const sectionEnd =
      headings.slice(position + 1).find((next) => next.level <= heading.level)
        ?.index ?? lines.length;
    for (let index = heading.index; index < sectionEnd; index += 1) {
      removed.add(index);
    }
    for (const ref of refs) {
      events.add(ref);
    }
  }

  return {
    body: lines.filter((_, index) => !removed.has(index)).join('\n'),
    events: [...events],
  };
}

function fencedLines(lines: Array<string>): Set<number> {
  const fenced = new Set<number>();
  let fence: string | undefined;
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence === undefined) {
      if (marker !== undefined) {
        fence = marker;
      }
    } else {
      fenced.add(index);
      if (marker !== undefined && marker.startsWith(fence[0] ?? '')) {
        fence = undefined;
      }
    }
    if (fence !== undefined) {
      fenced.add(index);
    }
  }
  return fenced;
}

export function parseHookConfig(text: string): HookConfig {
  const value: unknown = parse(text);
  if (!Check(HooksFile, value)) {
    const [problem] = Errors(HooksFile, value);
    throw new Error(
      `${problem?.instancePath || '/'} ${problem?.message ?? 'is invalid'}`,
    );
  }
  const config: HookConfig = new Map();
  for (const [event, entries] of Object.entries(value.hooks ?? {})) {
    config.set(
      event,
      entries.map((entry) => toHook(entry)),
    );
  }
  return config;
}

export function selectHooks(
  config: HookConfig,
  event: string,
): { runnable: Array<Hook>; conditional: Array<Hook> } {
  const enabled = (config.get(event) ?? [])
    .filter((hook) => hook.enabled)
    .toSorted((left, right) => left.priority - right.priority);
  return {
    runnable: enabled.filter((hook) => hook.condition === undefined),
    conditional: enabled.filter((hook) => hook.condition !== undefined),
  };
}

export function composeSteps(steps: Array<Step>): string {
  const [only] = steps;
  if (steps.length === 1 && only !== undefined) {
    return only.body;
  }
  const blocks = steps.map((step, index) => {
    const hook = step.hook === undefined ? '' : ` hook="${step.hook}"`;
    return `<step number="${index + 1}" command="/${step.command}"${hook}>\n${step.body.trim()}\n</step>`;
  });
  return [
    'Run these steps in order. If a step fails, stop, report the failure and do not run later steps.',
    ...blocks,
  ].join('\n\n');
}

export function createRunner(send: (text: string) => void): {
  input: (
    event: Pick<InputEvent, 'text' | 'images'>,
    ctx: RunnerContext,
  ) => Promise<InputEventResult>;
  settled: (aborted: boolean, ctx: RunnerContext) => Promise<void>;
} {
  let pending: Array<PendingOptional> = [];

  async function input(
    event: Pick<InputEvent, 'text' | 'images'>,
    ctx: RunnerContext,
  ): Promise<InputEventResult> {
    const match = INPUT_PATTERN.exec(event.text.trim());
    const command = match?.[1];
    if (command === undefined) {
      return { action: 'continue' };
    }
    const template = await readTemplate(ctx.cwd, command);
    if (template === undefined) {
      return { action: 'continue' };
    }
    const { body, events } = stripHookSections(template);
    if (events.length === 0) {
      return { action: 'continue' };
    }
    if (hookReferences(body).length > 0) {
      ctx.ui.notify(
        `speckit-hooks: could not remove every hook section from /${command}; running the unmodified template`,
        'warning',
      );
      return { action: 'continue' };
    }

    const args = match?.[2]?.trim() ?? '';
    const config = await loadConfig(ctx);
    const deferred: Array<PendingOptional> = [];
    try {
      const steps: Array<Step> = [];
      for (const name of events.filter((item) => item.startsWith('before_'))) {
        for (const hook of await chooseBeforeHooks(config, name, ctx)) {
          steps.push(await hookStep(ctx.cwd, hook, name, args));
        }
      }
      steps.push({ command, hook: undefined, body: expand(body, args) });
      for (const name of events.filter((item) => item.startsWith('after_'))) {
        const hooks = runnableHooks(config, name, ctx);
        for (const hook of hooks.filter((entry) => !entry.optional)) {
          steps.push(await hookStep(ctx.cwd, hook, name, args));
        }
        const optional = hooks.filter((entry) => entry.optional);
        if (optional.length > 0) {
          deferred.push({ event: name, hooks: optional, args });
        }
      }
      pending.push(...deferred);
      return withImages(composeSteps(steps), event.images);
    } catch (error) {
      ctx.ui.notify(
        `speckit-hooks: /${command} not run: ${errorMessage(error)}`,
        'error',
      );
      return { action: 'handled' };
    }
  }

  async function settled(aborted: boolean, ctx: RunnerContext): Promise<void> {
    const queued = pending;
    pending = [];
    if (queued.length === 0 || aborted || !ctx.hasUI) {
      return;
    }
    const steps: Array<Step> = [];
    try {
      for (const group of queued) {
        for (const hook of group.hooks) {
          if (await confirmHook(hook, ctx)) {
            steps.push(await hookStep(ctx.cwd, hook, group.event, group.args));
          }
        }
      }
    } catch (error) {
      ctx.ui.notify(`speckit-hooks: ${errorMessage(error)}`, 'error');
      return;
    }
    if (steps.length > 0) {
      send(composeSteps(steps));
    }
  }

  return { input, settled };
}

export default function speckitHooks(pi: ExtensionAPI): void {
  const runner = createRunner((text) => {
    pi.sendUserMessage(text);
  });
  pi.on('input', (event, ctx) => runner.input(event, ctx));
  pi.on('agent_settled', (event, ctx) => runner.settled(event.aborted, ctx));
}

function withImages(
  text: string,
  images: InputEvent['images'],
): InputEventResult {
  return images === undefined
    ? { action: 'transform', text }
    : { action: 'transform', text, images };
}

async function chooseBeforeHooks(
  config: HookConfig,
  event: string,
  ctx: RunnerContext,
): Promise<Array<Hook>> {
  const chosen: Array<Hook> = [];
  for (const hook of runnableHooks(config, event, ctx)) {
    if (!hook.optional) {
      chosen.push(hook);
    } else if (ctx.hasUI && (await confirmHook(hook, ctx))) {
      chosen.push(hook);
    }
  }
  return chosen;
}

function runnableHooks(
  config: HookConfig,
  event: string,
  ctx: RunnerContext,
): Array<Hook> {
  const { runnable, conditional } = selectHooks(config, event);
  for (const hook of conditional) {
    ctx.ui.notify(
      `speckit-hooks: skipped /${hook.command} for ${event}; conditions are not evaluated`,
      'info',
    );
  }
  return runnable;
}

function confirmHook(hook: Hook, ctx: RunnerContext): Promise<boolean> {
  const message = [hook.prompt ?? `Run /${hook.command}?`, hook.description]
    .filter((line): line is string => line !== undefined)
    .join('\n');
  return ctx.ui.confirm(`Spec Kit hook: /${hook.command}`, message);
}

async function hookStep(
  cwd: string,
  hook: Hook,
  event: string,
  args: string,
): Promise<Step> {
  const template = await readTemplate(cwd, hook.command);
  if (template === undefined) {
    throw new Error(`no prompt template for hook /${hook.command}`);
  }
  return { command: hook.command, hook: event, body: expand(template, args) };
}

async function loadConfig(ctx: RunnerContext): Promise<HookConfig> {
  let text: string;
  try {
    text = await readFile(join(ctx.cwd, '.specify', 'extensions.yml'), 'utf8');
  } catch (error) {
    if (isMissing(error)) {
      return new Map();
    }
    throw error;
  }
  try {
    return parseHookConfig(text);
  } catch (error) {
    ctx.ui.notify(
      `speckit-hooks: .specify/extensions.yml could not be read (${errorMessage(error)}); no hooks were run`,
      'error',
    );
    return new Map();
  }
}

async function readTemplate(
  cwd: string,
  command: string,
): Promise<string | undefined> {
  try {
    return stripFrontmatter(
      await readFile(join(cwd, '.pi', 'prompts', `${command}.md`), 'utf8'),
    );
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

function expand(body: string, args: string): string {
  return body.replaceAll('$ARGUMENTS', args);
}

function toHook(entry: Static<typeof HookEntry>): Hook {
  const condition = entry.condition ?? undefined;
  return {
    extension: entry.extension,
    command: entry.command,
    enabled: entry.enabled ?? true,
    optional: entry.optional ?? true,
    priority: entry.priority ?? DEFAULT_PRIORITY,
    prompt: entry.prompt,
    description: entry.description,
    condition: condition?.trim() ? condition : undefined,
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
