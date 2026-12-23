import { isAbsolute } from 'node:path';
import { Type } from 'typebox';
import type { Static, TProperties } from 'typebox';
import { Check, Errors } from 'typebox/value';
import { stages } from './validation.ts';

const optionalPath = Type.Optional(
  Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
);
const optionalLimit = Type.Optional(
  Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
);
/** Refuses unknown names, so a misspelled option fails instead of doing nothing. */
function options<Fields extends TProperties>(fields: Fields) {
  return Type.Object(fields, { additionalProperties: false });
}
const optionalToggle = Type.Optional(
  options({ enable: Type.Optional(Type.Boolean()) }),
);
export const extensionConfig = options({
  tasks: optionalToggle,
  verify: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      beforeFinish: Type.Optional(
        Type.Array(Type.Enum([...stages], { type: 'string' })),
      ),
    }),
  ),
  usage: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      costLimit: Type.Optional(
        Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()]),
      ),
    }),
  ),
  doctor: optionalToggle,
  prompts: optionalToggle,
  checkpoints: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      automatic: Type.Optional(Type.Boolean()),
      retention: optionalLimit,
    }),
  ),
  editor: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      neovimExecutable: optionalPath,
    }),
  ),
  followup: optionalToggle,
  guard: optionalToggle,
  header: optionalToggle,
  interviewer: optionalToggle,
  memory: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      databasePath: optionalPath,
      autoRecall: Type.Optional(Type.Boolean()),
      maxRecallTokens: optionalLimit,
    }),
  ),
  skills: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      groups: Type.Optional(Type.Array(Type.String())),
      include: Type.Optional(Type.Array(Type.String())),
      exclude: Type.Optional(Type.Array(Type.String())),
    }),
  ),
  statusline: optionalToggle,
  subagents: Type.Optional(
    options({
      enable: Type.Optional(Type.Boolean()),
      rolesDir: optionalPath,
      taskLimit: optionalLimit,
      parallelLimit: optionalLimit,
      routing: Type.Optional(
        options({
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
        }),
      ),
    }),
  ),
  telemetry: optionalToggle,
});

export type ExtensionConfig = Static<typeof extensionConfig>;

export function readExtensionConfig(json: string | undefined): ExtensionConfig {
  const value: unknown = json === undefined ? {} : JSON.parse(json);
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
  return value;
}
