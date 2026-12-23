import { isAbsolute } from 'node:path';
import { Type } from 'typebox';
import type { Static, TProperties } from 'typebox';
import { Check, Default, Errors } from 'typebox/value';
import { stages } from './verify/stages.ts';

function toggle(description: string, isOn = true) {
  return Type.Optional(Type.Boolean({ default: isOn, description }));
}

function path(description: string) {
  return Type.Optional(
    Type.Union([Type.String({ minLength: 1 }), Type.Null()], {
      default: null,
      description,
    }),
  );
}

function limit(initial: number, description: string) {
  return Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: Number.MAX_SAFE_INTEGER,
      default: initial,
      description,
    }),
  );
}

function cost(initial: number | null, description: string) {
  return Type.Optional(
    Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()], {
      default: initial,
      description,
    }),
  );
}

function role(initial: string, description: string) {
  return Type.Optional(
    Type.Union([Type.String({ pattern: '^[A-Za-z0-9_-]+$' }), Type.Null()], {
      default: initial,
      description,
    }),
  );
}

function model(description: string) {
  return Type.Optional(
    Type.Union(
      [Type.String({ pattern: String.raw`^[^/\s]+/\S+$` }), Type.Null()],
      {
        default: null,
        description,
      },
    ),
  );
}

function names(description: string) {
  return Type.Optional(Type.Array(Type.String(), { default: [], description }));
}

function options<Fields extends TProperties>(fields: Fields) {
  return Type.Object(fields, { additionalProperties: false, default: {} });
}

export const extensionConfig = options({
  checkpoints: Type.Optional(
    options({
      enable: toggle('Enable checkpoint creation and recovery.'),
      automatic: toggle('Capture files before direct edits and writes.'),
      retention: limit(
        20,
        'Number of automatic file snapshots to retain per workspace. The first snapshot of each file stays for a day.',
      ),
      bash: toggle(
        'Capture files that Bash commands change, so `/undo` and rewinds can restore them.',
      ),
    }),
  ),
  code: Type.Optional(
    options({
      enable: toggle(
        'Register the `code` tool and add new errors to edit results.',
      ),
    }),
  ),
  doctor: Type.Optional(
    options({ enable: toggle('Enable interactive diagnostics.') }),
  ),
  editor: Type.Optional(
    options({
      enable: toggle('Load the Vim prompt and transcript editor.'),
      neovimExecutable: path(
        'Absolute path to `nvim`. The default is `nvim` from `PATH`. In Nix, set `editor.neovimPackage` instead.',
      ),
    }),
  ),
  followup: Type.Optional(
    options({ enable: toggle('Enable the `/followup` command.') }),
  ),
  goal: Type.Optional(
    options({
      enable: toggle('Enable the `/goal` command.'),
      rounds: limit(5, 'Stop a goal after this many checks.'),
      minutes: limit(60, 'Stop a goal after this many minutes of work.'),
      costLimit: cost(
        10,
        'Stop a goal when it has cost this much in USD, or `null` for no limit.',
      ),
    }),
  ),
  guard: Type.Optional(
    options({
      enable: toggle(
        'Ask before destructive commands and private file access when the sandbox is off.',
      ),
    }),
  ),
  header: Type.Optional(
    options({ enable: toggle('Show the custom startup header.') }),
  ),
  history: Type.Optional(
    options({
      enable: toggle(
        'Register the `session_search` tool and the `/history` command.',
      ),
    }),
  ),
  interviewer: Type.Optional(
    options({ enable: toggle('Register the `ask_user` tool.') }),
  ),
  jobs: Type.Optional(
    options({
      enable: toggle('Enable the background jobs tool and panel.'),
    }),
  ),
  loopGuard: Type.Optional(
    options({
      enable: toggle('Steer, then stop, a run that repeats the same step.'),
    }),
  ),
  memory: Type.Optional(
    options({
      enable: toggle('Register the `/memory` command.'),
      autoRecall: toggle(
        'Recall matching project memories in trusted workspaces.',
      ),
      maxRecallTokens: limit(
        1500,
        'Estimated token budget for memories added per prompt.',
      ),
      databasePath: path(
        'Set an absolute runtime path for the SQLite memory database.',
      ),
    }),
  ),
  notifications: Type.Optional(
    options({
      enable: toggle(
        'Send a terminal notification when a run of at least 10 seconds ends or waits for an answer.',
      ),
    }),
  ),
  outputDigest: Type.Optional(
    options({
      enable: toggle(
        'Add the first lines and error lines of long Bash output to the result.',
      ),
    }),
  ),
  planMode: Type.Optional(
    options({
      enable: toggle(
        'Register `/plan-mode`, a read-only planning mode that ends with your approval.',
      ),
    }),
  ),
  prompts: Type.Optional(
    options({ enable: toggle('Load bundled prompt templates.') }),
  ),
  router: Type.Optional(
    options({
      enable: toggle(
        'Offer the `agent/auto` model when `plan` and `build` are set.',
      ),
      plan: model(
        'Model that explores, plans and makes the first edit, as `provider/model`.',
      ),
      build: model(
        'Model that continues after the first edit, as `provider/model`. Summaries and subagents without a model use it too.',
      ),
    }),
  ),
  skills: Type.Optional(
    options({
      enable: toggle('Register the `/skill` installer.'),
      groups: names('Load [bundled skill groups](#bundled-skills).'),
      include: names('Load additional bundled skills by name.'),
      exclude: names('Remove named skills from the bundled selection.'),
    }),
  ),
  statusline: Type.Optional(
    options({ enable: toggle('Show the custom status line.') }),
  ),
  subagents: Type.Optional(
    options({
      enable: toggle('Register the `subagent` tool.'),
      rolesDir: path(
        'Use Markdown roles from this directory in place of the shipped roles.',
      ),
      taskLimit: limit(
        8,
        'Limit the number of tasks per batch, and of background writers that work or wait for review.',
      ),
      parallelLimit: limit(
        4,
        'Limit how many read-only tasks or background writers run at once. A batch of tasks with a role that can write runs one at a time.',
      ),
      routing: Type.Optional(
        options({
          enable: toggle('Enable deterministic automatic routing.', false),
          trace: role(
            'scout',
            'Role for exact symbol-investigation requests, or `null` to disable.',
          ),
          review: role(
            'reviewer',
            'Role for exact file-review requests, or `null` to disable.',
          ),
          timeoutMs: Type.Optional(
            Type.Integer({
              minimum: 1000,
              maximum: 300_000,
              default: 60_000,
              description:
                'Cancel automatic children after this many milliseconds (1,000–300,000).',
            }),
          ),
        }),
      ),
    }),
  ),
  tasks: Type.Optional(
    options({ enable: toggle('Enable the tasks tool and panel.') }),
  ),
  telemetry: Type.Optional(
    options({
      enable: toggle(
        'Load the telemetry extension. Export requires an endpoint.',
      ),
    }),
  ),
  toolTimeout: Type.Optional(
    options({
      enable: toggle('Stop a run when one tool call runs too long.'),
      minutes: limit(
        30,
        'Stop a run when one tool call runs longer than this many minutes. `ask_user` and `subagent` are exempt.',
      ),
    }),
  ),
  usage: Type.Optional(
    options({
      enable: toggle('Enable local cost and usage reporting.'),
      costLimit: cost(
        null,
        'Stop a run when the session cost in USD reaches this limit. Agent warns at 80%.',
      ),
    }),
  ),
  verify: Type.Optional(
    options({
      enable: toggle('Discover and run project checks.'),
      beforeFinish: Type.Optional(
        Type.Array(Type.Enum([...stages], { type: 'string' }), {
          default: [],
          description:
            'Checks to run when a run edited files: `build`, `check`, `lint`, `typecheck`, `test` or `knip`.',
        }),
      ),
    }),
  ),
});

export type ExtensionConfig = Static<typeof extensionConfig>;

export function readExtensionConfig(json: string | undefined): ExtensionConfig {
  const value = Default(
    extensionConfig,
    json === undefined ? {} : JSON.parse(json),
  );
  if (!Check(extensionConfig, value)) {
    const [error] = Errors(extensionConfig, value);
    const reason =
      error?.keyword === 'boolean'
        ? 'unknown option'
        : `${error?.message}. Numeric limits must be positive safe integers`;
    throw new Error(
      `Invalid AGENT_BUNDLED_EXTENSIONS configuration at ${error?.instancePath || '/'}: ${reason}.`,
    );
  }
  const databasePath = value.memory?.databasePath;
  if (databasePath && !isAbsolute(databasePath)) {
    throw new Error('Memory database path must be absolute.');
  }
  const { plan, build } = value.router ?? {};
  if (!plan !== !build) {
    throw new Error('Set both router.plan and router.build, or neither.');
  }
  return value;
}
