import { sandboxArguments } from './arguments.ts';
import { loadPolicy } from './policy.ts';
import type { SandboxPolicy } from './policy.ts';
import {
  emptyOverrides,
  loadOverrides,
  mergePolicy,
  overridesPath,
  resolveMode,
} from './overrides.ts';
import type { SandboxMode, SandboxOverrides } from './overrides.ts';

export interface SandboxConfiguration {
  agentDir: string;
  args: Array<string>;
  policyPath: string | undefined;
  basePolicy: SandboxPolicy | undefined;
  policy: SandboxPolicy | undefined;
  overrides: SandboxOverrides;
  active: boolean;
  switchingAllowed: boolean;
  nextMode: SandboxMode | null;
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
      nextMode: null,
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
    nextMode: requestedMode,
    overridesPath: overridesPath(agentDir),
  };
}
