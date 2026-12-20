import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  getAgentDir,
  parseArgs,
  ProjectTrustStore,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';

export function workspaceRoot(cwd: string): string {
  const start = realpathSync(cwd);
  for (let directory = start; ; directory = dirname(directory)) {
    if (existsSync(join(directory, '.git'))) {
      return directory;
    }
    if (dirname(directory) === directory) {
      return start;
    }
  }
}

// Pi may assume trust when no project resource needs approval and save that
// decision on reload. Preserve the first explicit decision across replacements.
const approvals = new Map<string, boolean>();
const installed = new WeakSet<ExtensionAPI>();
function workspaceKey(cwd: string) {
  return JSON.stringify([getAgentDir(), cwd]);
}

export function installWorkspaceTrust(pi: ExtensionAPI) {
  if (installed.has(pi)) {
    return;
  }
  installed.add(pi);
  const { projectTrustOverride } = parseArgs(process.argv.slice(2));
  let sawTrustEvent = false;
  pi.on('project_trust', () => {
    sawTrustEvent = true;
    return { trusted: 'undecided' };
  });
  pi.on('session_start', (_event, context) => {
    const key = workspaceKey(context.cwd);
    if (!approvals.has(key)) {
      approvals.set(
        key,
        context.isProjectTrusted() &&
          (sawTrustEvent ||
            projectTrustOverride === true ||
            new ProjectTrustStore(getAgentDir()).get(context.cwd) === true),
      );
    }
  });
}

export function isTrustedWorkspace(ctx: ExtensionContext) {
  return (
    ctx.isProjectTrusted() && approvals.get(workspaceKey(ctx.cwd)) === true
  );
}
