import { sandboxArguments } from './arguments.ts';
import { loadPolicy } from './policy.ts';
import type { SandboxPolicy } from './policy.ts';
import {
  editableFields,
  emptyOverrides,
  loadOverrides,
  mergePolicy,
  overridesPath,
  resolveMode,
} from './overrides.ts';
import type { SandboxOverrides } from './overrides.ts';

export interface SandboxConfiguration {
  agentDir: string;
  args: Array<string>;
  policyPath: string | undefined;
  basePolicy: SandboxPolicy | undefined;
  readonly policy: SandboxPolicy | undefined;
  overrides: SandboxOverrides;
  active: boolean;
  switchingAllowed: boolean;
  overridesPath: string;
}

export function resolveSandboxConfiguration(
  args: Array<string>,
  cwd: string,
  defaultAgentDir: string,
  policyPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
): SandboxConfiguration {
  const parsed = sandboxArguments(args, cwd, defaultAgentDir, false);
  const agentDir = parsed.agentDir;
  const overrides = loadOverrides(agentDir);
  if (policyPath === undefined) {
    if (
      overrides.mode !== null ||
      Object.values(overrides).some(
        (value) => Array.isArray(value) && value.length > 0,
      )
    ) {
      throw new Error(
        'Sandbox overrides exist, but no base sandbox policy is configured.',
      );
    }
    return {
      agentDir,
      args,
      policyPath,
      basePolicy: undefined,
      policy: undefined,
      overrides: emptyOverrides(),
      active: false,
      switchingAllowed: false,
      overridesPath: overridesPath(agentDir),
    };
  }
  const basePolicy = loadPolicy(policyPath);
  const switchingAllowed = basePolicy.switchableDefault !== undefined;
  const requestedMode = switchingAllowed ? overrides.mode : null;
  const active = resolveMode(basePolicy, requestedMode);
  if (active && platform !== 'darwin') {
    throw new Error(
      `Agent sandboxing requires macOS; isolation is unavailable on ${platform}.`,
    );
  }
  return {
    agentDir,
    args: active ? sandboxArguments(args, cwd, defaultAgentDir).args : args,
    policyPath,
    basePolicy,
    policy: mergePolicy(basePolicy, overrides),
    overrides,
    active,
    switchingAllowed,
    overridesPath: overridesPath(agentDir),
  };
}

export function policyState(configuration?: SandboxConfiguration) {
  if (!configuration?.basePolicy || !configuration.policy) {
    return undefined;
  }
  const {
    active,
    switchingAllowed,
    overrides,
    basePolicy: base,
    policy: launched,
  } = configuration;
  const policy = mergePolicy(base, overrides);
  const pending = editableFields.some(
    (field) =>
      policy[field].length !== launched[field].length ||
      policy[field].some((value) => !launched[field].includes(value)),
  );
  const nextActive = resolveMode(
    base,
    switchingAllowed ? overrides.mode : null,
  );
  return {
    basePolicy: base,
    launched,
    policy,
    pending,
    nextActive,
    restart: active !== nextActive || pending,
  };
}
