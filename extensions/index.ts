import { isAbsolute } from 'node:path';
import type { InlineExtension } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { Check } from 'typebox/value';

import editor from './editor/index.ts';
import header from './header.ts';
import interviewer from './interviewer.ts';
import memory from './memory.ts';
import { sandboxExtension } from './sandbox/index.ts';
import type { Sandbox } from './sandbox/runtime.ts';
import skills from './skills.ts';
import statusline from './statusline.ts';
import subagents from './subagents/index.ts';
import telemetry from './telemetry/index.ts';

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
    }),
  ),
  skills: optionalToggle,
  statusline: optionalToggle,
  subagents: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      rolesDir: optionalPath,
      taskLimit: optionalLimit,
      parallelLimit: optionalLimit,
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
      'Invalid AGENT_BUNDLED_EXTENSIONS configuration. Subagent limits must be positive safe integers.',
    );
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
  if (sandbox) {
    extensions.push(sandboxExtension(sandbox));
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
    extensions.push((pi) => memory(pi, config.memory?.databasePath, sandbox));
  }
  if (config.skills?.enable !== false) {
    extensions.push(skills);
  }
  if (config.statusline?.enable !== false) {
    extensions.push(statusline);
  }
  if (config.subagents?.enable !== false) {
    extensions.push((pi) => subagents(pi, sandbox, config.subagents));
  }
  if (config.telemetry?.enable !== false) {
    extensions.push(telemetry);
  }
  return extensions;
}
