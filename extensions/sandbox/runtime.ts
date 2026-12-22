import { mkdtempSync, realpathSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { exactRedactor, isPathWithin, isRecord } from '@devastion/lib';
import { parseArgs } from '@earendil-works/pi-coding-agent';
import type {
  AgentToolResult,
  BashOperations,
} from '@earendil-works/pi-coding-agent';
import { recordAction } from '../telemetry/index.ts';
import { isDestructive, requireApproval } from './approvals.ts';
import type { Approval } from './approvals.ts';
import { gitHookPaths, gitUserFiles, gitWarning } from './git.ts';
import { loadPolicy, seatbeltProfile, toolCredentials } from './policy.ts';
import { runSeatbelt, verifySeatbelt } from './process.ts';
import type { ReadOptions } from './read-options.ts';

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

const workerBufferLimit = 64 * 1024 * 1024;
const mutationPreparationTimeout = 30;

function isWorkerResult(value: unknown): value is AgentToolResult<unknown> {
  return (
    isRecord(value) &&
    Array.isArray(value['content']) &&
    value['content'].every(
      (item: unknown) =>
        isRecord(item) &&
        ((item['type'] === 'text' && typeof item['text'] === 'string') ||
          (item['type'] === 'image' &&
            typeof item['data'] === 'string' &&
            typeof item['mimeType'] === 'string')),
    )
  );
}

export function sandboxArguments(
  args: Array<string>,
  cwd: string,
  defaultAgentDir: string,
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
  if (parseArgs(sessionArgs).extensions?.length) {
    throw new Error('External extensions are disabled in the Agent sandbox.');
  }
  const command = sessionArgs[0];
  if (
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

interface PiTerminalOutput {
  splitIncompleteAnsiSuffix(text: string): {
    complete: string;
    pending: string;
  };
  stripAnsi(text: string): string;
}

function isPiTerminalOutput(value: unknown): value is PiTerminalOutput {
  return (
    isRecord(value) &&
    typeof value['splitIncompleteAnsiSuffix'] === 'function' &&
    typeof value['stripAnsi'] === 'function'
  );
}

function isPiShellOutput(value: unknown): value is {
  sanitizeBinaryOutput(text: string): string;
} {
  return isRecord(value) && typeof value['sanitizeBinaryOutput'] === 'function';
}

async function terminalOutput() {
  const pi = import.meta.resolve('@earendil-works/pi-coding-agent');
  const ansi: unknown = await import(new URL('./utils/ansi.js', pi).href);
  const shell: unknown = await import(new URL('./utils/shell.js', pi).href);
  if (!isPiTerminalOutput(ansi) || !isPiShellOutput(shell)) {
    throw new Error(
      'Pi shell output APIs changed. Review the sandbox redaction pipeline.',
    );
  }
  return {
    ...ansi,
    sanitize: (text: string) => shell.sanitizeBinaryOutput(text),
  };
}

export async function createSandbox(
  policyPath: string,
  workspace: string,
  worker: string,
  agentDir: string,
) {
  if (process.platform !== 'darwin') {
    throw new Error('Agent sandboxing requires macOS.');
  }
  const policy = loadPolicy(policyPath);
  const terminal = await terminalOutput();
  const root = realpathSync(workspace);
  const temporary = realpathSync(
    mkdtempSync(join('/private/tmp', 'agent-sandbox-')),
  );
  process.once('exit', () => removeEmptyTemporaryDirectory(temporary));
  const { credentials, env } = toolCredentials(policy, process.env, temporary);
  const redactor = exactRedactor(credentials);
  function maskedError(error: unknown) {
    return new Error(
      redactor.mask(error instanceof Error ? error.message : String(error)),
    );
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

  let approvalQueue = Promise.resolve();
  function approve(
    approver: Approval,
    decision: typeof policy.network,
    title: string,
    description: string,
    signal?: AbortSignal,
  ) {
    const prompt = () =>
      requireApproval(
        decision,
        approver,
        title,
        redactor.mask(description),
        signal,
      ).then(
        () => recordAction(approver, 'approval', 'approved'),
        (error: unknown) => {
          recordAction(
            approver,
            'approval',
            signal?.aborted ? 'cancelled' : 'denied',
          );
          throw error;
        },
      );
    if (decision !== 'ask' || !approver.hasUI) {
      return prompt();
    }
    const next = approvalQueue.then(prompt);
    approvalQueue = next.catch(() => undefined);
    return next;
  }

  function shell(approver: Approval, network = false): BashOperations {
    return {
      async exec(command, cwd, { onData, timeout, signal }) {
        try {
          const directory = workingDirectory(cwd);
          if (isDestructive(command)) {
            await approve(
              approver,
              policy.destructiveCommands,
              'Destructive operation',
              command,
              signal,
            );
          }
          if (network) {
            await approve(
              approver,
              policy.network,
              'Network access',
              command,
              signal,
            );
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

  async function fileCall<Details>(
    name: string,
    args: unknown,
    cwd: string,
    expectedVersion: string | undefined,
    signal?: AbortSignal,
    readOptions?: ReadOptions,
  ): Promise<
    { result: AgentToolResult<Details> } | { error: string; version?: string }
  > {
    signal?.throwIfAborted();
    const mutation = name === 'edit' || name === 'write' || name === 'restore';
    const chunks: Array<Buffer> = [];
    const errors: Array<Buffer> = [];
    const limit = new AbortController();
    const combined = signal
      ? AbortSignal.any([signal, limit.signal])
      : limit.signal;
    let size = 0;
    function collect(target: Array<Buffer>, chunk: Buffer) {
      size += chunk.length;
      if (size > workerBufferLimit) {
        limit.abort();
        return;
      }
      target.push(chunk);
    }
    const status = await runSeatbelt(
      {
        profile: profiles.offline,
        program: process.execPath,
        args: mutation ? [workerPath, '--prepare-mutation'] : [workerPath],
        cwd: workingDirectory(cwd),
        env,
      },
      {
        input: JSON.stringify({ name, args, expectedVersion, readOptions }),
        onStdout: (chunk) => collect(chunks, chunk),
        onStderr: (chunk) => collect(errors, chunk),
        signal: combined,
        timeout: mutation ? mutationPreparationTimeout : undefined,
        waitForCommit: mutation,
      },
    ).catch((error: unknown) => {
      if (limit.signal.aborted) {
        throw new Error('Sandbox tool output exceeded the worker limit.');
      }
      throw error;
    });
    if (limit.signal.aborted) {
      throw new Error('Sandbox tool output exceeded the worker limit.');
    }
    if (status !== 0) {
      const stderr = Buffer.concat(errors).toString('utf8').trim();
      throw new Error(
        `Sandbox tool exited with code ${status}.${stderr ? `\n${stderr}` : ''}`,
      );
    }
    let response: unknown;
    try {
      response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('Invalid response from the sandbox tool.');
    }
    if (isRecord(response)) {
      if (typeof response['error'] === 'string') {
        return {
          error: response['error'],
          ...(typeof response['version'] === 'string'
            ? { version: response['version'] }
            : null),
        };
      }
      const result = response['result'];
      if (isWorkerResult(result)) {
        // The worker uses the same Pi definition as the caller, including its details type.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return { result: redactor.data(result as AgentToolResult<Details>) };
      }
    }
    throw new Error('Invalid response from the sandbox tool.');
  }

  let mutations = Promise.resolve();
  function file<Details>(
    name: string,
    args: unknown,
    cwd: string,
    approver: Approval,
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
            policy.destructiveCommands,
            'Destructive operation',
            'Restore ' + args['original']['path'],
            signal,
          );
        }
        let response = await fileCall<Details>(
          name,
          args,
          cwd,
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
            policy.destructiveCommands,
            'Destructive operation',
            `Overwrite ${String(path)}`,
            signal,
          );
          response = await fileCall<Details>(
            name,
            args,
            cwd,
            response.version,
            signal,
          );
        }
        if ('error' in response) {
          throw new Error(response.error);
        }
        return response.result;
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
    gitWarning: gitWarning(root, policy.extraReadPaths),
    shell,
    file,
  };
}

export type Sandbox = Awaited<ReturnType<typeof createSandbox>>;
