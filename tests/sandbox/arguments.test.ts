import { expect, test } from 'vite-plus/test';
import { sandboxArguments } from '../../extensions/sandbox/arguments.ts';

test('sandbox flags take effect before the positional argument separator', () => {
  expect(
    sandboxArguments(
      ['--agent-dir', 'profile', '--', '-e'],
      '/work',
      '/default',
    ),
  ).toEqual({
    agentDir: '/work/profile',
    args: ['--no-extensions', '--no-mcp', '--agent-dir', 'profile', '--', '-e'],
  });
  expect(() =>
    sandboxArguments(['-e', 'extension.ts'], '/work', '/default'),
  ).toThrow('External extensions');
  expect(() =>
    sandboxArguments(['--agent-dir', 'profile', 'mcp'], '/work', '/default'),
  ).toThrow('mcp');
});
