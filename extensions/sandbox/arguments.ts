import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from '@earendil-works/pi-coding-agent';

/** Reads the CLI arguments and refuses those that a sandbox can't confine. */
export function sandboxArguments(
  args: Array<string>,
  cwd: string,
  defaultAgentDir: string,
  enforceSandboxRestrictions = true,
) {
  let agentDir = defaultAgentDir;
  const sessionArgs: Array<string> = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      sessionArgs.push(...args.slice(index));
      break;
    }
    if (arg === '--agent-dir') {
      const directory = args[++index];
      if (!directory) {
        throw new Error('--agent-dir requires a directory.');
      }
      agentDir = resolve(cwd, directory.replace(/^~(?=\/|$)/u, homedir()));
    } else if (arg !== undefined) {
      sessionArgs.push(arg);
    }
  }
  if (enforceSandboxRestrictions && parseArgs(sessionArgs).extensions?.length) {
    throw new Error('External extensions are disabled in the Agent sandbox.');
  }
  const command = sessionArgs[0];
  if (
    enforceSandboxRestrictions &&
    command &&
    [
      'mcp',
      'config',
      'install',
      'uninstall',
      'update',
      'remove',
      'list',
    ].includes(command)
  ) {
    throw new Error(`The ${command} command is disabled in the Agent sandbox.`);
  }
  return {
    agentDir,
    args: command === 'auth' ? args : ['--no-extensions', '--no-mcp', ...args],
  };
}
