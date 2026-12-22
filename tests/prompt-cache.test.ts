import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { saveMemory, workspaceRoot } from '../extensions/memory/store.ts';
import { expect, test } from 'vite-plus/test';
import { localAgent } from './harness/agent-cli.ts';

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
