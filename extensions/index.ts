import { isAbsolute } from 'node:path';
import type { InlineExtension } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { Check } from 'typebox/value';

import { bundledSkills, selectedSkills } from './bundled-skills.ts';
import changes from './changes.ts';
import checkpoints from './checkpoints.ts';
import doctor from './doctor.ts';
import editor from './editor/index.ts';
import header from './header.ts';
import interviewer from './interviewer.ts';
import memory from './memory.ts';
import prompts from './prompts.ts';
import { sandboxExtension } from './sandbox/index.ts';
import type { Sandbox } from './sandbox/runtime.ts';
import skills from './skills.ts';
import statusline from './statusline.ts';
import subagents from './subagents/index.ts';
import tasks from './tasks.ts';
import telemetry from './telemetry/index.ts';
import usage from './usage.ts';
import verify from './verify.ts';

const optionalPath = Type.Optional(
  Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
);
const optionalLimit = Type.Optional(
  Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
);
const optionalToggle = Type.Optional(
  Type.Object({ enable: Type.Optional(Type.Boolean()) }),
);
const extensionConfig = Type.Object({
  tasks: optionalToggle,
  changes: optionalToggle,
  verify: optionalToggle,
  usage: optionalToggle,
  doctor: optionalToggle,
  prompts: optionalToggle,
  checkpoints: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      automatic: Type.Optional(Type.Boolean()),
      retention: optionalLimit,
    }),
  ),
  editor: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      neovimExecutable: optionalPath,
    }),
  ),
  header: optionalToggle,
  interviewer: optionalToggle,
  memory: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      databasePath: optionalPath,
      autoRecall: Type.Optional(Type.Boolean()),
      maxRecallTokens: optionalLimit,
    }),
  ),
  skills: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      groups: Type.Optional(Type.Array(Type.String())),
      include: Type.Optional(Type.Array(Type.String())),
      exclude: Type.Optional(Type.Array(Type.String())),
    }),
  ),
  statusline: optionalToggle,
  subagents: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      rolesDir: optionalPath,
      taskLimit: optionalLimit,
      parallelLimit: optionalLimit,
      routing: Type.Optional(
        Type.Object(
          {
            enable: Type.Optional(Type.Boolean()),
            trace: Type.Optional(
              Type.Union([
                Type.String({ pattern: String.raw`^[\w-]+$` }),
                Type.Null(),
              ]),
            ),
            review: Type.Optional(
              Type.Union([
                Type.String({ pattern: String.raw`^[\w-]+$` }),
                Type.Null(),
              ]),
            ),
            timeoutMs: Type.Optional(
              Type.Integer({ minimum: 1000, maximum: 300_000 }),
            ),
          },
          { additionalProperties: false },
        ),
      ),
    }),
  ),
  telemetry: optionalToggle,
});

export function readExtensionConfig(
  json: string | undefined,
): Static<typeof extensionConfig> {
  const value: unknown = json === undefined ? {} : JSON.parse(json);
  if (!Check(extensionConfig, value)) {
    throw new Error(
      'Invalid AGENT_BUNDLED_EXTENSIONS configuration. Numeric limits must be positive safe integers.',
    );
  }
  const routing = value.subagents?.routing;
  if (routing === null) {
    throw new Error('Subagent routing must be an object.');
  }
  const databasePath = value.memory?.databasePath;
  if (databasePath && !isAbsolute(databasePath)) {
    throw new Error('Memory database path must be absolute.');
  }
  return value;
}

export function bundledExtensions(
  config: Static<typeof extensionConfig>,
  sandbox?: Sandbox,
): Array<InlineExtension> {
  const extensions: Array<InlineExtension> = [];
  const automatic =
    config.checkpoints?.enable !== false &&
    config.checkpoints?.automatic !== false;
  if (sandbox) {
    extensions.push(sandboxExtension(sandbox, undefined, automatic));
  }
  if (config.editor?.enable !== false) {
    extensions.push((pi) =>
      editor(pi, config.editor?.neovimExecutable ?? undefined),
    );
  }
  if (config.header?.enable !== false) {
    extensions.push(header);
  }
  if (config.interviewer?.enable !== false) {
    extensions.push(interviewer);
  }
  if (config.memory?.enable !== false) {
    extensions.push((pi) =>
      memory(pi, config.memory?.databasePath, sandbox, config.memory),
    );
  }
  if (config.skills?.enable !== false) {
    extensions.push(skills);
  }
  const selected = selectedSkills(config.skills ?? {});
  if (selected.size > 0) {
    extensions.push((pi) => bundledSkills(pi, selected));
  }
  if (config.statusline?.enable !== false) {
    extensions.push(statusline);
  }
  if (config.subagents?.enable !== false) {
    extensions.push((pi) =>
      subagents(pi, sandbox, {
        ...config.subagents,
        ...(automatic
          ? {
              childExtension: (context) => (childPi) =>
                checkpoints(childPi, sandbox, config.checkpoints, context),
            }
          : null),
      }),
    );
  }
  if (config.tasks?.enable !== false) {
    extensions.push(tasks);
  }
  if (config.changes?.enable !== false) {
    extensions.push((pi) =>
      changes(pi, sandbox, config.editor?.neovimExecutable),
    );
  }
  if (config.verify?.enable !== false) {
    extensions.push((pi) => verify(pi, sandbox));
  }
  if (config.usage?.enable !== false) {
    extensions.push(usage);
  }
  if (config.checkpoints?.enable !== false) {
    extensions.push((pi) => checkpoints(pi, sandbox, config.checkpoints));
  }
  if (config.prompts?.enable !== false) {
    extensions.push(prompts);
  }
  if (config.doctor?.enable !== false) {
    const disabled = new Set(
      Object.entries(config).flatMap(([name, value]) =>
        value?.enable === false ? [name] : [],
      ),
    );
    const enabled = Object.keys(extensionConfig.properties).filter(
      (name) => !disabled.has(name),
    );
    extensions.push((pi) =>
      doctor(
        pi,
        enabled,
        sandbox,
        config.memory?.databasePath,
        config.subagents?.rolesDir,
        config.editor?.neovimExecutable,
      ),
    );
  }
  if (config.telemetry?.enable !== false) {
    extensions.push(telemetry);
  }
  return extensions;
}
