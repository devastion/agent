import { expect, test } from 'vite-plus/test';
import { bundledExtensions, readExtensionConfig } from '../extensions/index.ts';

test('registers all bundled extensions by default', () => {
  expect(bundledExtensions(readExtensionConfig(undefined))).toHaveLength(5);
});

test.each(['editor', 'header', 'statusline', 'subagents', 'telemetry'])(
  'can disable the %s extension independently',
  (name) => {
    const config = readExtensionConfig(
      JSON.stringify({ [name]: { enable: false } }),
    );
    expect(bundledExtensions(config)).toHaveLength(4);
  },
);

test.each(['taskLimit', 'parallelLimit'])(
  'requires a positive safe %s',
  (field) => {
    for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '4']) {
      const json = JSON.stringify({ subagents: { [field]: value } });
      expect(() => readExtensionConfig(json)).toThrow('positive safe integers');
    }
  },
);
