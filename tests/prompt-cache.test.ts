import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { saveMemory, workspaceRoot } from '../extensions/memory/store.ts';
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import { childPrompt, localAgent } from './harness/agent-cli.ts';

test('forwards the previous patch only to the reviewer, keeping the parent prefix intact', async () => {
  const requests: Array<Array<unknown>> = [];
  const task = { agent: 'reviewer', task: childPrompt, includeLastDiff: true };
  const command = 'git --no-pager diff --cached --no-color -- example.ts';
  await using agent = await localAgent((messages) => {
    if (agent.requestOrder.at(-1) === 'child') {
      return undefined;
    }
    requests.push(messages);
    if (requests.length === 1) {
      return { name: 'bash', input: { command } };
    }
    if (requests.length === 2) {
      return { name: 'subagent', input: { tasks: [task] } };
    }
    return undefined;
  });
  const git = (...args: Array<string>) =>
    execFileSync('git', args, { cwd: agent.cwd, encoding: 'utf8' });
  git('init', '-q');
  new ProjectTrustStore(join(agent.cwd, 'profile')).set(agent.cwd, true);
  writeFileSync(
    join(agent.cwd, 'example.ts'),
    'export const patchMarker = 1;\n',
  );
  git('add', 'example.ts');
  const patch = git(...command.split(' ').slice(1)).trimEnd();
  const result = await agent.run();
  expect(result.stdout + result.stderr).not.toContain('No eligible Git diff');
  expect(agent.requestOrder).toEqual(['parent', 'parent', 'child', 'parent']);
  const [first = [], second = [], third = []] = requests;
  expect(second.slice(0, first.length)).toEqual(first);
  expect(third.slice(0, second.length)).toEqual(second);
  expect(JSON.stringify(third).split('patchMarker')).toHaveLength(2);
  const [child] = agent.childRequests;
  expect(child?.messages).toContain(JSON.stringify(patch).slice(1, -1));
  expect(child?.toolNames).toEqual(['read', 'grep', 'find', 'ls']);
}, 30_000);

test('recall and routing keep earlier messages unchanged for the prompt cache', async () => {
  const requests: Array<Array<unknown>> = [];
  await using agent = await localAgent(
    (messages) => {
      if (!JSON.stringify(messages).includes('Locate the definition of')) {
        requests.push(messages);
      }
      return undefined;
    },
    {
      prompt: 'Check the indentation again',
      role: '---\nname: scout\ndescription: Fixture role\ntools: [read]\n---\nRespond to the task.\n',
    },
  );
  const databasePath = join(agent.cwd, 'memory.db');
  mkdirSync(join(agent.cwd, '.git'));
  await saveMemory(
    databasePath,
    'Use tabs for indentation',
    workspaceRoot(realpathSync(agent.cwd)),
  );
  await agent.run(['Trace indentation', 'Explain the indentation'], {
    AGENT_BUNDLED_EXTENSIONS: JSON.stringify({
      memory: { databasePath },
      subagents: { routing: { enable: true } },
    }),
  });

  expect(requests).toHaveLength(3);
  const [first = [], second = [], third = []] = requests;
  expect(second.slice(0, first.length)).toEqual(first);
  expect(third.slice(0, second.length)).toEqual(second);
  const final = JSON.stringify(third);
  expect(final.split('Use tabs for indentation')).toHaveLength(2);
  expect(final.split('Independent subagent evidence')).toHaveLength(2);
  const text = JSON.stringify(first);
  expect(text.indexOf('Trace indentation')).toBeLessThan(
    text.indexOf('Independent subagent evidence'),
  );
});
