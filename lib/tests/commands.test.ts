import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { runCommand, workspaceRoot } from '@devastion/lib';

test('workspace identity is canonical and shared by Git subdirectories', () => {
  using project = mkdtempDisposableSync(join(tmpdir(), 'agent-project-'));
  const child = join(project.path, 'src');
  mkdirSync(child);
  expect(workspaceRoot(child)).toBe(realpathSync(child));
  mkdirSync(join(project.path, '.git'));
  expect(workspaceRoot(child)).toBe(realpathSync(project.path));
});

test('bounds command output, propagates exit codes and honors cancellation', async () => {
  const controller = new AbortController();
  const result = await runCommand('test', '.', controller.signal, {
    async exec(_, cwd, { onData, signal }) {
      expect(signal).toBe(controller.signal);
      expect(cwd).toBe('.');
      onData(Buffer.alloc(300_000));
      onData(Buffer.from('end'));
      return { exitCode: 2 };
    },
  });
  expect(result.code).toBe(2);
  expect(result.output).toMatch(/^\[Output truncated\]/u);
  expect(result.output.endsWith('end')).toBe(true);
  expect(result.output.length).toBeLessThan(263_000);
  controller.abort();
  await expect(runCommand('test', '.', controller.signal)).rejects.toThrow();
});

test('returns a byte-exact tail across wrap boundaries', async () => {
  const chunks = [
    Buffer.alloc(262_143, 65),
    Buffer.from('abc'),
    Buffer.alloc(262_149, 66),
    Buffer.from('end'),
  ];
  const { output } = await runCommand(
    'test',
    '.',
    new AbortController().signal,
    {
      async exec(_, __, { onData }) {
        for (const chunk of chunks) {
          onData(chunk);
        }
        return { exitCode: 0 };
      },
    },
  );
  expect(output).toBe(
    '[Output truncated]\n' +
      Buffer.concat(chunks).subarray(-262_144).toString(),
  );
});
