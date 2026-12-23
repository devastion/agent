import { join } from 'node:path';
import { isPathWithin, isPrivatePath } from '@devastion/lib/files';
import type { policyState } from './configuration.ts';
import type { SandboxPolicy } from './policy.ts';
import { repositoryProtection } from './seatbelt-profile.ts';
import type { PathAccess } from './worker/protocol.ts';

function denied(path: string, policy: SandboxPolicy) {
  return (
    policy.deniedPaths.some((dir) => isPathWithin(dir, path)) ||
    (policy.redactionFile !== null && isPathWithin(policy.redactionFile, path))
  );
}

function protectedFile(root: string, path: string, policy: SandboxPolicy) {
  return (
    policy.protectRepository &&
    (repositoryProtection.directories.some((dir) =>
      isPathWithin(join(root, dir), path),
    ) ||
      repositoryProtection.files.some((file) => join(root, file) === path))
  );
}

export function permissionHint(
  root: string,
  path: string,
  policy: SandboxPolicy,
  writing: boolean,
) {
  if (isPrivatePath(path) || denied(path, policy)) {
    return 'This path matches a sandbox restriction. Leave it untouched.';
  }
  if (writing && protectedFile(root, path, policy)) {
    return 'Repository protection makes this path read-only. Return the proposed change for review.';
  }
  return 'Check /sandbox explain <path> in Agent. Approval does not change filesystem access.';
}

function rule(root: string, path: string, policy: SandboxPolicy) {
  if (isPrivatePath(path)) {
    return 'credential path restriction';
  }
  if (denied(path, policy)) {
    return 'explicit denial';
  }
  if (protectedFile(root, path, policy)) {
    return 'repository protection (read-only)';
  }
  if (isPathWithin(root, path)) {
    return 'workspace';
  }
  if (policy.extraReadPaths.some((dir) => isPathWithin(dir, path))) {
    return 'extra read path';
  }
  return 'outside the workspace and extra read paths';
}

const results = {
  allowed: 'permitted',
  denied: 'denied (the OS or the sandbox may be responsible)',
  missing: 'missing path or invalid parent directory',
  unknown: 'inconclusive',
};

export function accessReport(
  root: string,
  path: string,
  probe: PathAccess,
  agentDir: string,
  {
    launched: active,
    policy: next,
    restart,
    nextActive,
  }: NonNullable<ReturnType<typeof policyState>>,
) {
  const target = probe.target ?? path;
  const hide = (value: string) =>
    isPrivatePath(value) ||
    denied(value, active) ||
    denied(value, next) ||
    isPathWithin(agentDir, value);
  const currentRule = rule(root, target, active);
  const nextRule = rule(root, target, next);
  const lines = [
    'Path: ' + (hide(path) ? '[private]' : path),
    ...(target !== path
      ? ['Resolved: ' + (hide(path) || hide(target) ? '[private]' : target)]
      : []),
    'Worker read check: ' + results[probe.read],
    'Active path match: ' + currentRule,
    'Restart required: ' + (restart ? 'yes' : 'no'),
  ];
  if (!probe.target && probe.read === 'denied') {
    lines.push(
      'The worker could not resolve the target. The path match uses the requested path only.',
    );
  }
  if (restart) {
    lines.push('After restart: ' + (nextActive ? nextRule : 'sandbox off'));
  }
  if (probe.read === 'missing') {
    lines.push('Check the spelling and whether the dependency or file exists.');
  } else if (restart && (currentRule !== nextRule || !nextActive)) {
    lines.push(
      'Review /sandbox diff. Restart Agent to apply pending settings, then check again.',
    );
  } else if (protectedFile(root, target, active)) {
    lines.push(
      'Repository protection prevents writes here. Return proposed edits for review.',
    );
  } else if (probe.read !== 'allowed') {
    lines.push(
      hide(target)
        ? 'Leave protected paths untouched.'
        : 'Check /sandbox list and OS permissions. A linked dependency may resolve outside the workspace.',
    );
  } else {
    lines.push('Read access passed. This check does not test writes.');
  }
  return lines.join('\n');
}
