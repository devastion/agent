import { join } from 'node:path';
import { isRecord } from '@devastion/lib';
import { expect, test } from 'vite-plus/test';
import groups from '../skills/groups.json' with { type: 'json' };
import { localAgent } from './harness/agent-cli.ts';

/**
 * Characters that every session sends before the first prompt. When a change is
 * worth its size, record the new number here.
 */
const recorded = { system: 3421, tools: 4191, skills: 7939 };
const margin = 1.1;

function text(value: unknown) {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
}

async function firstRequest(skills: object) {
  let system = '';
  let tools: Array<unknown> = [];
  await using agent = await localAgent((messages, declared) => {
    system ||= messages
      .filter((message) => isRecord(message) && message['role'] === 'system')
      .map((message) => text(isRecord(message) && message['content']))
      .join('\n');
    tools = declared;
    return undefined;
  });
  await agent.run([], {
    // Your own skills and instructions are not part of the measurement.
    HOME: agent.cwd,
    AGENT_BUNDLED_EXTENSIONS: JSON.stringify({ skills }),
  });
  for (const path of [agent.cwd, join(import.meta.dirname, '..')]) {
    system = system.replaceAll(path, '');
  }
  return { system: system.length, tools };
}

test('keeps the system prompt, tools and skill list close to their recorded size', async () => {
  const [plain, full] = await Promise.all([
    firstRequest({}),
    firstRequest({ groups: Object.keys(groups) }),
  ]);
  const tools = plain.tools.map((tool) => ({
    name:
      isRecord(tool) && isRecord(tool['function']) && tool['function']['name'],
    size: text(tool).length,
  }));
  const size = {
    system: plain.system,
    tools: tools.reduce((total, tool) => total + tool.size, 0),
    skills: full.system - plain.system,
  };
  const largest = tools
    .sort((a, b) => b.size - a.size)
    .map(({ name, size }) => `${String(name)} ${size}`)
    .join(', ');
  const message = `Measured ${JSON.stringify(size)}. Tools: ${largest}`;
  expect(size.system, message).toBeGreaterThan(0);
  expect(size.skills, message).toBeGreaterThan(0);
  expect(size.system, message).toBeLessThan(recorded.system * margin);
  expect(size.tools, message).toBeLessThan(recorded.tools * margin);
  expect(size.skills, message).toBeLessThan(recorded.skills * margin);
}, 30_000);
