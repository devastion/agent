import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vite-plus/test';
import {
  runSeatbelt,
  verifySeatbelt,
} from '../../extensions/sandbox/process.ts';
import { createSandbox } from '../../extensions/sandbox/runtime.ts';
import { policyFixture } from './fixture.ts';

vi.mock(import('../../extensions/sandbox/process.ts'), () => ({
  runSeatbelt: vi.fn(),
  verifySeatbelt: vi.fn(),
}));

test.skipIf(process.platform !== 'darwin')(
  'removes temporary files when Seatbelt verification fails during setup',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agent-setup-test-'));
    const policy = join(cwd, 'policy.json');
    await writeFile(policy, JSON.stringify(policyFixture));
    let temporary: string | undefined;
    const exitHandlers = process.listenerCount('exit');
    vi.mocked(verifySeatbelt).mockImplementation(({ profile }) => {
      temporary = /"(\/private\/tmp\/agent-sandbox-[^"]+)"/u.exec(profile)?.[1];
      throw new Error('synthetic Seatbelt setup failure');
    });
    try {
      await expect(
        createSandbox(policy, cwd, import.meta.filename, join(cwd, 'profile')),
      ).rejects.toThrow('synthetic Seatbelt setup failure');
      if (!temporary) {
        throw new Error('Seatbelt profile did not include its temp directory.');
      }
      await expect(access(temporary)).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(process.listenerCount('exit')).toBe(exitHandlers);
    } finally {
      vi.mocked(verifySeatbelt).mockReset();
      await rm(cwd, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform !== 'darwin')(
  'cancels a stalled mutation before commit and releases the queue',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'agent-mutation-test-'));
    try {
      const policy = join(cwd, 'policy.json');
      await writeFile(policy, JSON.stringify(policyFixture));
      const sandbox = await createSandbox(
        policy,
        cwd,
        import.meta.filename,
        join(cwd, 'profile'),
      );
      try {
        const started = Promise.withResolvers<void>();
        const result = { content: [{ type: 'text', text: 'done' }] };
        const worker = vi
          .mocked(runSeatbelt)
          .mockImplementationOnce((_invocation, options) => {
            expect(options.waitForCommit).toBe(true);
            expect(options.timeout).toBeGreaterThan(0);
            const signal = options.signal;
            expect(signal).toBeDefined();
            started.resolve();
            return new Promise((_resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => reject(new Error('aborted')),
                { once: true },
              );
            });
          })
          .mockImplementationOnce(async (_invocation, options) => {
            options.onStdout(Buffer.from(JSON.stringify({ result })));
            return 0;
          });
        const approver = { hasUI: false, ui: { confirm: vi.fn() } };
        const controller = new AbortController();
        const edit = sandbox.file('edit', {}, cwd, approver, controller.signal);
        const write = sandbox.file(
          'write',
          {},
          cwd,
          approver,
          controller.signal,
        );
        const queued = expect(write).rejects.toThrow('aborted');
        const aborted = expect(edit).rejects.toThrow('aborted');
        const subsequent = sandbox.file('write', {}, cwd, approver);
        await started.promise;
        controller.abort();
        await aborted;
        await queued;
        await expect(subsequent).resolves.toEqual(result);
        expect(worker).toHaveBeenCalledTimes(2);
      } finally {
        await rm(sandbox.temporary, { recursive: true, force: true });
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
);
