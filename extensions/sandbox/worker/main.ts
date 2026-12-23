import { constants, writeSync } from 'node:fs';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import {
  isRecord,
  errorMessage,
  hasErrorCode,
} from '@devastion/lib/diagnostics';
import {
  captureFile,
  restoreFile,
  isValidSnapshot,
} from '@devastion/lib/files';
import { isSandboxFileOperation } from '@devastion/lib/permissions';
import {
  createEditTool,
  createFindTool,
  createGrepTool,
  createLsTool,
  createReadTool,
  createWriteTool,
} from '@earendil-works/pi-coding-agent';
import type { Static, TSchema } from 'typebox';
import { Check } from 'typebox/value';
import { fileVersion, replaceFile } from './replace-file.ts';
import {
  workerCommitSignal,
  workerPrepareMutationArgument,
  workerProbeArgument,
} from './protocol.ts';
import { readOptionsSchema } from './read-options.ts';
import type { PathAccess } from './protocol.ts';

// Keep both probes inside the same offline profile as the file tools.
async function inspect(path: string): Promise<PathAccess> {
  const target = await realpath(path).catch(() => undefined);
  const details: PathAccess = { read: 'unknown', ...(target && { target }) };
  try {
    await access(path, constants.R_OK);
    details.read = 'allowed';
  } catch (error) {
    if (hasErrorCode(error, 'EPERM') || hasErrorCode(error, 'EACCES')) {
      details.read = 'denied';
    } else if (
      hasErrorCode(error, 'ENOENT') ||
      hasErrorCode(error, 'ENOTDIR')
    ) {
      details.read = 'missing';
    }
  }
  return details;
}

async function runTool(input: unknown, commit: () => Promise<void>) {
  if (!isRecord(input)) {
    throw new Error('Invalid sandbox tool request.');
  }
  const name = input['name'];
  if (name === 'inspect' && typeof input['args'] === 'string') {
    return { content: [], details: await inspect(input['args']) };
  }
  if (typeof name !== 'string' || !isSandboxFileOperation(name)) {
    throw new Error('Unknown sandbox tool.');
  }
  const cwd = process.cwd();
  const args = input['args'];
  function execute<T extends TSchema, R>(tool: {
    parameters: T;
    execute: (id: string, args: Static<T>) => Promise<R>;
  }) {
    if (!Check(tool.parameters, args)) {
      throw new Error('Invalid sandbox tool arguments.');
    }
    return tool.execute('sandbox', args);
  }

  switch (name) {
    case 'snapshot': {
      if (!isRecord(args) || typeof args['path'] !== 'string') {
        throw new Error('Invalid snapshot path.');
      }
      return { content: [], details: await captureFile(cwd, args['path']) };
    }
    case 'restore': {
      if (
        !isRecord(args) ||
        !isValidSnapshot(args['original']) ||
        typeof args['expected'] !== 'string'
      ) {
        throw new Error('Invalid restore request.');
      }
      await restoreFile(cwd, args['original'], args['expected'], commit);
      return { content: [], details: {} };
    }
    case 'read': {
      const options = input['readOptions'];
      if (options !== undefined && !Check(readOptionsSchema, options)) {
        throw new Error('Invalid sandbox read options.');
      }
      return execute(createReadTool(cwd, options));
    }
    case 'edit': {
      const versions = new Map<string, string>();
      return execute(
        createEditTool(cwd, {
          operations: {
            async readFile(path) {
              const version = await fileVersion(path);
              const content = await readFile(path);
              versions.set(path, version);
              return content;
            },
            access: (path) => access(path, constants.R_OK | constants.W_OK),
            writeFile: (path, content) => {
              const expected = versions.get(path);
              if (!expected) {
                throw new Error(
                  'Edit must read the destination before writing.',
                );
              }
              return replaceFile(path, content, commit, expected);
            },
          },
        }),
      );
    }
    case 'grep':
      return execute(createGrepTool(cwd));
    case 'find':
      return execute(createFindTool(cwd));
    case 'ls':
      return execute(createLsTool(cwd));
    case 'write':
      if (isRecord(args) && args['exclusive'] === true) {
        if (
          typeof args['path'] !== 'string' ||
          typeof args['content'] !== 'string'
        ) {
          throw new Error('Invalid export.');
        }
        await commit();
        await writeFile(args['path'], args['content'], {
          flag: 'wx',
          mode: 0o600,
        });
        return { content: [], details: {} };
      }
      return execute(
        createWriteTool(cwd, {
          operations: {
            mkdir: async (path) => {
              await mkdir(path, { recursive: true });
            },
            writeFile: async (path, content) => {
              const expected = input['expectedVersion'];
              if (typeof expected === 'string') {
                return replaceFile(path, content, commit, expected);
              }
              await commit();
              try {
                await writeFile(path, content, { flag: 'wx' });
              } catch (error) {
                if (hasErrorCode(error, 'EEXIST')) {
                  throw Object.assign(new Error('File already exists.'), {
                    overwriteVersion: await fileVersion(path),
                  });
                }
                throw error;
              }
            },
          },
        }),
      );
    default:
      throw new Error('Unknown sandbox tool.');
  }
}

if (process.argv[2] !== workerProbeArgument) {
  const control =
    process.argv[2] === workerPrepareMutationArgument
      ? createInterface({ input: process.stdin, crlfDelay: Infinity })
      : undefined;
  try {
    const messages = control?.[Symbol.asyncIterator]();
    const raw: unknown = messages
      ? (await messages.next()).value
      : await text(process.stdin);
    if (typeof raw !== 'string') {
      throw new Error('Missing sandbox tool request.');
    }
    const request: unknown = JSON.parse(raw);
    const result = await runTool(request, async () => {
      if (!messages) {
        throw new Error('Sandbox mutation requires a commit signal.');
      }
      writeSync(3, '1');
      const value: unknown = (await messages.next()).value;
      if (value !== workerCommitSignal) {
        throw new Error('Sandbox mutation stopped before writing.');
      }
    });
    process.stdout.write(JSON.stringify({ result }));
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        error: errorMessage(error),
        version: isRecord(error) ? error['overwriteVersion'] : undefined,
      }),
    );
  } finally {
    control?.close();
  }
}
