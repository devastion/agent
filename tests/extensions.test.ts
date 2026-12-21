import { expect, test } from 'vite-plus/test';
import { bundledExtensions, readExtensionConfig } from '../extensions/index.ts';
import interviewer from '../extensions/interviewer.ts';
import telemetry from '../extensions/telemetry/index.ts';
import skills from '../extensions/skills.ts';

test('registers all bundled extensions by default', () => {
  const extensions = bundledExtensions(readExtensionConfig(undefined));
  expect(extensions).toHaveLength(15);
  expect(extensions.at(-1)).toBe(telemetry);
  expect(extensions).toContain(interviewer);
  expect(extensions).toContain(skills);
});

test.each([
  'tasks',
  'changes',
  'verify',
  'usage',
  'checkpoints',
  'doctor',
  'prompts',
  'editor',
  'header',
  'interviewer',
  'memory',
  'skills',
  'statusline',
  'subagents',
  'telemetry',
])('can disable the %s extension independently', (name) => {
  const config = readExtensionConfig(
    JSON.stringify({ [name]: { enable: false } }),
  );
  const extensions = bundledExtensions(config);
  expect(extensions).toHaveLength(14);
  expect(extensions.includes(interviewer)).toBe(name !== 'interviewer');
  expect(extensions.includes(skills)).toBe(name !== 'skills');
});

test('accepts an absolute memory database path and rejects a relative path', () => {
  const databasePath = '/tmp/agent/memory.db';
  expect(
    readExtensionConfig(JSON.stringify({ memory: { databasePath } })).memory
      ?.databasePath,
  ).toBe(databasePath);
  expect(() =>
    readExtensionConfig(
      JSON.stringify({ memory: { databasePath: 'memory.db' } }),
    ),
  ).toThrow('Memory database path must be absolute.');
});

test.each(['taskLimit', 'parallelLimit'])(
  'requires a positive safe %s',
  (field) => {
    for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '4']) {
      const json = JSON.stringify({ subagents: { [field]: value } });
      expect(() => readExtensionConfig(json)).toThrow('positive safe integers');
    }
  },
);
