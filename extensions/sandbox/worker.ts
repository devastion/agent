import { mkdir, writeFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { isRecord } from '@devastion/lib';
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

async function runTool(input: unknown) {
  if (!isRecord(input)) {
    throw new Error('Invalid sandbox tool request.');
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

  switch (input['name']) {
    case 'read':
      return execute(createReadTool(cwd));
    case 'edit':
      return execute(createEditTool(cwd));
    case 'grep':
      return execute(createGrepTool(cwd));
    case 'find':
      return execute(createFindTool(cwd));
    case 'ls':
      return execute(createLsTool(cwd));
    case 'write':
      return execute(
        createWriteTool(cwd, {
          operations: {
            mkdir: async (path) => {
              await mkdir(path, { recursive: true });
            },
            writeFile: (path, content) =>
              writeFile(path, content, {
                flag: input['overwrite'] === true ? 'w' : 'wx',
              }),
          },
        }),
      );
    default:
      throw new Error('Unknown sandbox tool.');
  }
}

if (process.argv[2] !== '--probe') {
  try {
    const request: unknown = JSON.parse(await text(process.stdin));
    const result = await runTool(request);
    process.stdout.write(JSON.stringify({ result }));
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        exists: isRecord(error) && error['code'] === 'EEXIST',
      }),
    );
  }
}
