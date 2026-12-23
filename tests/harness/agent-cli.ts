import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '@devastion/lib';

const exec = promisify(execFile);
export const prompt = 'private-prompt-fixture';
export const reply = 'private-response-fixture';
export const childPrompt = 'private-child-task';
export const toolCallId = 'private-tool-call-id';
export const providerKey = 'private-provider-key';
export const contextMarker = 'workspace-context-fixture';

interface FixtureCall {
  name: string;
  input: object;
}

export async function localAgent(
  scripted?: (
    messages: Array<unknown>,
    tools: Array<unknown>,
    model: unknown,
  ) => FixtureCall | Array<FixtureCall> | 'overflow' | 'length' | undefined,
  options: { prompt?: string; role?: string; roleName?: string } = {},
) {
  const cwd = await mkdtemp(join(tmpdir(), 'agent-cli-test-'));
  const exports: Array<{
    path: string;
    auth: string | undefined;
    contentType: string | undefined;
    body: Buffer;
  }> = [];
  const requestOrder: Array<'child' | 'parent'> = [];
  const childRequests: Array<{
    toolNames: Array<string>;
    messages: string;
    authenticated: boolean;
  }> = [];
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    const chunks: Array<Buffer> = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      if (path === '/api/chat/completions') {
        const payload: unknown = JSON.parse(body.toString('utf8'));
        if (!isRecord(payload) || !Array.isArray(payload['messages'])) {
          response.writeHead(400).end();
          return;
        }
        const messages: Array<unknown> = payload['messages'];
        const last = messages.at(-1);
        const lastUser = messages.findLast(
          (message) => isRecord(message) && message['role'] === 'user',
        );
        const lastUserText = isRecord(lastUser)
          ? (JSON.stringify(lastUser['content']) ?? '')
          : '';
        const child =
          lastUserText.includes(childPrompt) ||
          lastUserText.includes('Locate the definition of') ||
          lastUserText.includes(
            'for correctness, regressions and missing tests.',
          );
        const tools: Array<unknown> = Array.isArray(payload['tools'])
          ? payload['tools']
          : [];
        requestOrder.push(child ? 'child' : 'parent');
        if (child) {
          const toolNames = tools.flatMap((tool) => {
            const fn = isRecord(tool) ? tool['function'] : undefined;
            return isRecord(fn) && typeof fn['name'] === 'string'
              ? [fn['name']]
              : [];
          });
          childRequests.push({
            toolNames,
            messages: JSON.stringify(messages),
            authenticated:
              request.headers.authorization === `Bearer ${providerKey}`,
          });
        }
        const delegate = isRecord(last) && last['role'] === 'user' && !child;
        const result = scripted
          ? scripted(messages, tools, payload['model'])
          : delegate
            ? {
                name: 'subagent',
                input: { tasks: [{ agent: 'scout', task: childPrompt }] },
              }
            : undefined;
        if (result === 'overflow') {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(
            JSON.stringify({ error: { message: 'Context window exceeded' } }),
          );
          return;
        }
        const call = result === 'length' ? undefined : result;
        const delta = call
          ? {
              role: 'assistant',
              tool_calls: (Array.isArray(call) ? call : [call]).map(
                (item, index) => ({
                  index,
                  id: scripted
                    ? `${toolCallId}-${messages.length}-${index}`
                    : toolCallId,
                  type: 'function',
                  function: {
                    name: item.name,
                    arguments: JSON.stringify(item.input),
                  },
                }),
              ),
            }
          : { role: 'assistant', content: reply };
        const chunk = {
          choices: [
            {
              index: 0,
              delta,
              finish_reason: call
                ? 'tool_calls'
                : result === 'length'
                  ? 'length'
                  : 'stop',
            },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
        return;
      }

      exports.push({
        path,
        auth: request.headers.authorization,
        contentType: request.headers['content-type'],
        body,
      });
      response.writeHead(path === '/unavailable' ? 503 : 200, {
        'content-type': 'application/x-protobuf',
      });
      response.end();
    });
  });
  async function close() {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await rm(cwd, { force: true, recursive: true });
  }
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('No TCP port');
    }
    const endpoint = `http://127.0.0.1:${address.port}`;
    const profile = join(cwd, 'profile');
    await mkdir(join(profile, 'agents'), { recursive: true });
    await writeFile(join(cwd, 'AGENTS.md'), contextMarker);
    const roleName = options.roleName ?? 'scout';
    await writeFile(
      join(profile, 'agents', `${roleName}.md`),
      options.role ??
        `---\nname: ${roleName}\ndescription: Fixture role\ntools: [read, bash]\n---\nRespond to the task.\n`,
    );
    await writeFile(
      join(profile, 'models.json'),
      JSON.stringify({
        providers: {
          fixture: {
            baseUrl: `${endpoint}/api`,
            api: 'openai-completions',
            apiKey: providerKey,
            models: ['fixture-model', 'build-model'].map((id) => ({
              id,
              contextWindow: 50_000,
            })),
          },
        },
      }),
    );
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith('OTEL_'),
        ),
      ),
      PI_OFFLINE: '1',
    };
    const bin = join(import.meta.dirname, '../../dist/cli.mjs');
    const baseArgs = [
      '--agent-dir',
      profile,
      '--no-session',
      '--approve',
      '--provider',
      'fixture',
      '--model',
      'fixture-model',
    ];
    return {
      cwd,
      endpoint,
      exports,
      childRequests,
      requestOrder,
      run(flags: Array<string> = [], otel: NodeJS.ProcessEnv = {}) {
        const result = exec(
          process.execPath,
          [bin, ...baseArgs, ...flags, '-p', options.prompt ?? prompt],
          { cwd, env: { ...env, ...otel }, timeout: 15_000 },
        );
        result.child.stdin?.end();
        return result;
      },
      rpc(environment: NodeJS.ProcessEnv, launcher?: string) {
        const flags = [...baseArgs, '--mode', 'rpc'];
        return spawn(
          launcher ?? process.execPath,
          launcher ? flags : [bin, ...flags],
          {
            cwd,
            env: { ...env, ...environment },
            stdio: 'pipe',
          },
        );
      },
      [Symbol.asyncDispose]: close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
