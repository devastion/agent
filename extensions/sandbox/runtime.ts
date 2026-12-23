import { mkdtempSync, realpathSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import {
  isDestructive,
  privatePath,
  isPathWithin,
  isRecord,
  errorMessage,
} from '@devastion/lib';
import type { Approver, SandboxFileOperation } from '@devastion/lib';
import { exactRedactor } from './redactor.ts';
import type {
  AgentToolResult,
  BashOperations,
} from '@earendil-works/pi-coding-agent';
import { approvalQueue } from './approval-queue.ts';
import { terminalOutput } from './terminal.ts';
import { workerClient } from './worker-client.ts';
import { gitHookPaths, gitUserFiles, gitWarning } from './git.ts';
import { loadPolicy, seatbeltProfile, toolCredentials } from './policy.ts';
import { runSeatbelt, verifySeatbelt } from './process.ts';
import type { ReadOptions } from './read-options.ts';
import type { ApprovalState } from './approval-state.ts';

function removeEmptyTemporaryDirectory(path: string) {
  try {
    rmdirSync(path);
  } catch {
    // Pi keeps truncated output files available after the session.
  }
}

function runtimeDirectory(file: string) {
  const directory = dirname(file);
  return directory.endsWith('/bin') || directory.endsWith('/dist')
    ? dirname(directory)
    : directory;
}

export async function createSandbox(
  policyPath: string,
  workspace: string,
  worker: string,
  agentDir: string,
  resolvedPolicy?: ReturnType<typeof loadPolicy>,
  approvalState?: ApprovalState,
) {
  if (process.platform !== 'darwin') {
    throw new Error('Agent sandboxing requires macOS.');
  }
  const root = realpathSync(workspace);
  if (privatePath(root)) {
    throw new Error(
      `The sandbox blocks paths that usually hold credentials, such as "sops" or "credentials", so tools cannot read this workspace: ${root}. Rename that folder or move the workspace.`,
    );
  }
  const policy = resolvedPolicy ?? loadPolicy(policyPath);
  const terminal = await terminalOutput();
  const temporary = realpathSync(
    mkdtempSync(join('/private/tmp', 'agent-sandbox-')),
  );
  process.once('exit', () => removeEmptyTemporaryDirectory(temporary));
  const { credentials, env } = toolCredentials(policy, process.env, temporary);
  const redactor = exactRedactor(credentials);
  const approve = approvalQueue(policy, redactor.mask, approvalState);
  function maskedError(error: unknown) {
    return new Error(redactor.mask(errorMessage(error)));
  }

  const installedPi = realpathSync(
    fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')),
  );
  const linkedDependencies = /^(.*\/pnpm\/store\/v\d+\/links)\//u.exec(
    installedPi,
  )?.[1];
  const workerPath = realpathSync(worker);
  const runtimePaths = [
    runtimeDirectory(realpathSync(process.execPath)),
    runtimeDirectory(workerPath),
    ...(linkedDependencies ? [linkedDependencies] : []),
  ];
  const privatePaths = [policyPath, agentDir];
  const paths = {
    workspace: root,
    temporary,
    runtimePaths,
    privatePaths,
    // Pi offers skills from both directories, so the model must be able to open them.
    skillPaths: [join(agentDir, 'skills'), join(homedir(), '.agents/skills')],
    userFiles: gitUserFiles(homedir()),
    hookPaths: policy.protectRepository ? gitHookPaths(root) : [],
  };
  const profiles = {
    offline: seatbeltProfile(policy, { ...paths, network: false }),
    online: seatbeltProfile(policy, { ...paths, network: true }),
  };
  for (const profile of policy.network === 'deny'
    ? [profiles.offline]
    : Object.values(profiles)) {
    try {
      verifySeatbelt({
        profile,
        program: process.execPath,
        args: [workerPath, '--probe'],
        cwd: root,
        env,
      });
    } catch (error) {
      throw maskedError(error);
    }
  }

  function workingDirectory(cwd: string) {
    const candidate = realpathSync(cwd);
    if (!isPathWithin(root, candidate)) {
      throw new Error(
        'The session directory is outside the sandbox workspace.',
      );
    }
    return candidate;
  }

  function shell(approver: Approver, network = false): BashOperations {
    return {
      async exec(command, cwd, { onData, timeout, signal }) {
        try {
          const directory = workingDirectory(cwd);
          if (isDestructive(command)) {
            await approve(approver, 'command', command, signal);
          }
          if (network) {
            await approve(approver, 'network', command, signal);
          }
          const cleaned = redactor.stream((text) => onData(Buffer.from(text)));
          const normalize = (text: string) =>
            terminal.sanitize(terminal.stripAnsi(text)).replaceAll('\r', '');
          let pendingAnsi = '';
          const raw = redactor.stream((text) => {
            const { complete, pending } = terminal.splitIncompleteAnsiSuffix(
              pendingAnsi + text,
            );
            pendingAnsi = pending;
            cleaned.push(normalize(complete));
          });
          const decoder = new StringDecoder('utf8');
          const append = (chunk: Buffer) => raw.push(decoder.write(chunk));
          try {
            const exitCode = await runSeatbelt(
              {
                profile: network ? profiles.online : profiles.offline,
                program: '/bin/bash',
                args: ['--noprofile', '--norc', '-c', `exec 2>&1\n${command}`],
                cwd: directory,
                env,
              },
              { onStdout: append, onStderr: append, timeout, signal },
            );
            return { exitCode };
          } finally {
            raw.push(decoder.end());
            raw.finish();
            cleaned.push(normalize(pendingAnsi));
            cleaned.finish();
          }
        } catch (error) {
          throw maskedError(error);
        }
      },
    };
  }

  const callWorker = workerClient(workerPath, profiles.offline, env);
  let mutations = Promise.resolve();
  function file<Details>(
    name: SandboxFileOperation,
    args: unknown,
    cwd: string,
    approver: Approver,
    signal?: AbortSignal,
    readOptions?: ReadOptions,
  ): Promise<AgentToolResult<Details>> {
    async function run() {
      try {
        if (name === 'restore') {
          if (
            !isRecord(args) ||
            !isRecord(args['original']) ||
            typeof args['original']['path'] !== 'string'
          ) {
            throw new Error('Invalid restore request.');
          }
          await approve(
            approver,
            'restore',
            'Restore ' + args['original']['path'],
            signal,
          );
        }
        let response = await callWorker<Details>(
          name,
          args,
          workingDirectory(cwd),
          undefined,
          signal,
          readOptions,
        );
        if (
          'error' in response &&
          response.version !== undefined &&
          name === 'write' &&
          !(isRecord(args) && args['exclusive'] === true)
        ) {
          const path = isRecord(args) ? args['path'] : undefined;
          await approve(
            approver,
            'overwrite',
            `Overwrite ${String(path)}`,
            signal,
          );
          response = await callWorker<Details>(
            name,
            args,
            workingDirectory(cwd),
            response.version,
            signal,
          );
        }
        if ('error' in response) {
          throw new Error(response.error);
        }
        return redactor.data(response.result);
      } catch (error) {
        throw maskedError(error);
      }
    }
    if (name !== 'edit' && name !== 'write' && name !== 'restore') {
      return run();
    }
    const next = mutations.then(run);
    mutations = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    temporary,
    redactor,
    protectsRepository: policy.protectRepository,
    policy,
    gitWarning: gitWarning(root, policy.extraReadPaths),
    shell,
    file,
  };
}

export type SandboxRuntime = Awaited<ReturnType<typeof createSandbox>>;
