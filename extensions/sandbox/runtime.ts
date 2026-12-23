import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { isRecord, errorMessage } from '@devastion/lib/diagnostics';
import type { ServerProcess } from '@devastion/lib/execution';
import { isPrivatePath, isPathWithin } from '@devastion/lib/files';
import type {
  ApprovalContext,
  SandboxFileOperation,
} from '@devastion/lib/permissions';
import { isPotentiallyDestructiveCommand } from './destructive-commands.ts';
import { needsOverwriteApproval } from './overwrite-approval.ts';
import { exactRedactor } from './redactor.ts';
import type {
  AgentToolResult,
  BashOperations,
} from '@earendil-works/pi-coding-agent';
import { approvalQueue } from './approvals/queue.ts';
import { terminalOutput } from './pi-terminal-output.ts';
import { workerClient } from './worker/client.ts';
import { gitHookPaths, gitUserFiles, gitWarning } from './git-paths.ts';
import { loadPolicy, toolCredentials } from './policy.ts';
import { seatbeltProfile, serverProfile } from './seatbelt-profile.ts';
import {
  runSeatbelt,
  startSeatbelt,
  verifySeatbelt,
} from './seatbelt-process.ts';
import type { ReadOptions } from './worker/read-options.ts';
import type { PathAccess } from './worker/protocol.ts';
import type { ApprovalState } from './approvals/session-state.ts';

function removeTemporaryDirectory(path: string) {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Some one-shot pi commands exit before normal shutdown.
  }
}

function runtimeDirectory(file: string) {
  const directory = dirname(file);
  return directory.endsWith('/bin') || directory.endsWith('/dist')
    ? dirname(directory)
    : directory;
}

export async function createSandbox(
  policyPath: string | undefined,
  workspace: string,
  worker: string,
  agentDir: string,
  resolvedPolicy?: ReturnType<typeof loadPolicy>,
  approvalState?: ApprovalState,
  isolated = false,
) {
  if (process.platform !== 'darwin') {
    throw new Error('Agent sandboxing requires macOS.');
  }
  const root = realpathSync(workspace);
  if (isPrivatePath(root)) {
    throw new Error(
      `The sandbox blocks paths that usually hold credentials, such as "sops" or "credentials", so tools cannot read this workspace: ${root}. Rename that folder or move the workspace.`,
    );
  }
  const policy =
    resolvedPolicy ?? (policyPath ? loadPolicy(policyPath) : undefined);
  if (!policy) {
    throw new Error('A sandbox policy is required.');
  }
  const terminal = await terminalOutput();
  const temporary = realpathSync(
    mkdtempSync(join('/private/tmp', 'agent-sandbox-')),
  );
  const removeTemporaryOnExit = () => removeTemporaryDirectory(temporary);
  process.once('exit', removeTemporaryOnExit);
  try {
    const { credentials, env } = toolCredentials(
      policy,
      process.env,
      temporary,
    );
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
    const privatePaths = [...(policyPath ? [policyPath] : []), agentDir];
    const paths = {
      workspace: root,
      temporary,
      runtimePaths,
      privatePaths,

      skillPaths: isolated
        ? []
        : [join(agentDir, 'skills'), join(homedir(), '.agents/skills')],
      userFiles: isolated ? [] : gitUserFiles(homedir()),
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

    function shell(
      approver: ApprovalContext,
      network = false,
      onStart?: () => void,
    ): BashOperations {
      return {
        async exec(command, cwd, { onData, timeout, signal }) {
          try {
            const directory = workingDirectory(cwd);
            if (
              isPotentiallyDestructiveCommand(command) ||
              (await needsOverwriteApproval(command, directory))
            ) {
              await approve(approver, 'command', command, signal);
            }
            if (network) {
              await approve(approver, 'network', command, signal);
            }
            onStart?.();
            const cleaned = redactor.stream((text) =>
              onData(Buffer.from(text)),
            );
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
                  args: [
                    '--noprofile',
                    '--norc',
                    '-c',
                    `exec 2>&1\n${command}`,
                  ],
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

    function server(
      program: string,
      args: ReadonlyArray<string>,
      cwd: string,
    ): ServerProcess {
      return startSeatbelt({
        profile: serverProfile(profiles.offline),

        program: '/bin/bash',
        args: [
          '--noprofile',
          '--norc',
          '-c',
          '"$0" "$@"; exit $?',
          program,
          ...args,
        ],
        cwd: workingDirectory(cwd),
        env,
      });
    }

    const callWorker = workerClient(workerPath, profiles.offline, env);
    let mutations = Promise.resolve();
    function file<Details>(
      name: SandboxFileOperation,
      args: unknown,
      cwd: string,
      approver: ApprovalContext,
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
      root,
      async inspect(path: string, signal?: AbortSignal): Promise<PathAccess> {
        const response = await callWorker<PathAccess>(
          'inspect',
          path,
          root,
          undefined,
          signal,
        );
        return 'error' in response
          ? { read: 'unknown' }
          : response.result.details;
      },
      temporary,
      redactor,
      protectsRepository: policy.protectRepository,
      policy,
      gitWarning: gitWarning(root, policy.extraReadPaths),
      shell,
      server,
      file,
      async dispose() {
        await mutations;
        await rm(temporary, { recursive: true, force: true });
        process.removeListener('exit', removeTemporaryOnExit);
      },
    };
  } catch (error) {
    process.removeListener('exit', removeTemporaryOnExit);
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

export async function createPreviewSandbox(
  workspace: string,
  parentWorkspace: string,
  worker: string,
  agentDir: string,
  policyPath: string | undefined,
  sourcePolicy: ReturnType<typeof loadPolicy> | undefined,
  approvalState?: ApprovalState,
) {
  const parentRoot = realpathSync(parentWorkspace);
  const base: ReturnType<typeof loadPolicy> = sourcePolicy ?? {
    network: 'deny',
    destructiveCommands: 'allow',
    extraReadPaths: [],
    deniedPaths: [],
    allowedEnvironmentVariables: [],
    redactEnvironmentVariables: [],
    redactionFile: null,
    protectRepository: true,
  };
  const deniedPaths = base.deniedPaths.map((path) => {
    if (isPathWithin(parentRoot, path)) {
      const relativePath = relative(parentRoot, resolve(path));
      if (!relativePath) {
        throw new Error('The preview workspace intersects a denied path.');
      }
      return join(workspace, relativePath);
    }
    if (isPathWithin(path, parentRoot)) {
      throw new Error('The preview workspace intersects a denied path.');
    }
    return path;
  });
  const policy: ReturnType<typeof loadPolicy> = {
    ...base,
    allowedEnvironmentVariables: [],
    network: 'deny',
    destructiveCommands: 'allow',
    extraReadPaths: [],
    deniedPaths,
    protectRepository: true,
  };
  return createSandbox(
    policyPath,
    workspace,
    worker,
    agentDir,
    policy,
    approvalState,
    true,
  );
}

export type SandboxRuntime = Awaited<ReturnType<typeof createSandbox>>;
