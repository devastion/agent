import { expect, test } from 'vite-plus/test';
import { selectedSkills } from '../extensions/bundle.ts';
import { bundledExtensions, readExtensionConfig } from '../extensions/index.ts';
import interviewer from '../extensions/interviewer.ts';
import telemetry from '../extensions/telemetry/index.ts';
import skills from '../extensions/skills/index.ts';

test('registers all bundled extensions by default', () => {
  const extensions = bundledExtensions(readExtensionConfig(undefined));
  expect(extensions).toHaveLength(21);
  expect(extensions.at(-1)).toBe(telemetry);
  expect(extensions).toContain(interviewer);
  expect(extensions).toContain(skills);
});

test.each([
  'tasks',
  'verify',
  'usage',
  'checkpoints',
  'doctor',
  'prompts',
  'editor',
  'followup',
  'goal',
  'guard',
  'header',
  'interviewer',
  'code',
  'jobs',
  'memory',
  'router',
  'skills',
  'statusline',
  'subagents',
  'telemetry',
])('can disable the %s extension independently', (name) => {
  const config = readExtensionConfig(
    JSON.stringify({ [name]: { enable: false } }),
  );
  const extensions = bundledExtensions(config);
  expect(extensions).toHaveLength(20);
  expect(extensions.includes(interviewer)).toBe(name !== 'interviewer');
  expect(extensions.includes(skills)).toBe(name !== 'skills');
});

test('fills in the defaults of options that are left out', () => {
  const config = readExtensionConfig('{"memory":{"autoRecall":false}}');
  expect(config.memory).toEqual({
    enable: true,
    autoRecall: false,
    maxRecallTokens: 1500,
    databasePath: null,
  });
  expect(config.checkpoints?.retention).toBe(20);
  expect(config.subagents?.routing?.enable).toBe(false);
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

function readRouter(router: object) {
  return readExtensionConfig(JSON.stringify({ router })).router;
}

test('needs both router models as provider/model', () => {
  const models = { plan: 'openrouter/vendor/large', build: 'local/small' };
  expect(readRouter(models)).toMatchObject(models);
  expect(() => readRouter({ plan: models.plan })).toThrow('Set both');
  expect(() => readRouter({ build: models.build })).toThrow('Set both');
  expect(() => readRouter({ ...models, build: 'small' })).toThrow(
    'Invalid AGENT_BUNDLED_EXTENSIONS',
  );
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

test.each([
  {},
  { enable: true },
  { trace: 'custom_1', review: 'docs-reviewer', timeoutMs: 1000 },
  { trace: null, review: null, timeoutMs: 300_000 },
])(
  'preserves routing settings without registering another extension: %o',
  (routing) => {
    const config = readExtensionConfig(
      JSON.stringify({ subagents: { routing } }),
    );
    expect(config.subagents?.routing).toMatchObject(routing);
    expect(bundledExtensions(config)).toHaveLength(21);
    expect(
      bundledExtensions({ subagents: { enable: false, routing } }),
    ).toHaveLength(20);
  },
);

test.each([
  null,
  { enable: 'true' },
  { trace: '' },
  { trace: '../scout' },
  { review: 'bad role' },
  { review: false },
  { timeoutMs: 999 },
  { timeoutMs: 300_001 },
  { timeoutMs: 1000.5 },
  { unknown: true },
])('rejects invalid routing configuration %o', (routing) => {
  const json = JSON.stringify({ subagents: { routing } });
  expect(() => readExtensionConfig(json)).toThrow(
    'Invalid AGENT_BUNDLED_EXTENSIONS',
  );
});

test('expands bundled groups and applies exclusions after individual selections', () => {
  const config = readExtensionConfig(
    JSON.stringify({
      skills: {
        enable: false,
        groups: ['agent-engineering', 'agent-engineering'],
        include: ['testing', 'agent-evaluation'],
        exclude: ['agent-evaluation'],
      },
    }),
  );
  expect(selectedSkills(config.skills ?? {})).toEqual(
    new Set([
      'skill-authoring',
      'prompt-engineering',
      'context-engineering',
      'agent-tool-design',
      'agent-orchestration',
      'testing',
    ]),
  );
  const extensions = bundledExtensions(config);
  expect(extensions).not.toContain(skills);
  expect(extensions).toHaveLength(20);
});

test('uses the single bundle extension for prompts and selected skills', () => {
  const baseline = bundledExtensions({}).length;
  const include = ['verification'];
  expect(bundledExtensions({ skills: { include } })).toHaveLength(baseline);
  expect(
    bundledExtensions({ prompts: { enable: false }, skills: { include } }),
  ).toHaveLength(baseline);
  expect(
    bundledExtensions({
      prompts: { enable: false },
      skills: { include, exclude: include },
    }),
  ).toHaveLength(baseline - 1);
});

test.each(['groups', 'include', 'exclude'])(
  'requires an array of names for skills.%s',
  (field) => {
    for (const value of ['testing', [1], null]) {
      const json = JSON.stringify({ skills: { [field]: value } });
      expect(() => readExtensionConfig(json)).toThrow(
        'Invalid AGENT_BUNDLED_EXTENSIONS',
      );
    }
  },
);

test.each([
  { groups: ['missing'] },
  { include: ['../outside'] },
  { exclude: ['misspelled'] },
])('rejects unknown bundled skill selections %o', (selection) => {
  const config = readExtensionConfig(JSON.stringify({ skills: selection }));
  expect(() => bundledExtensions(config)).toThrow('Unknown bundled skill');
});
