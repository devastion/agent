import { describe, expect, it } from 'vite-plus/test';
import type {
  ApprovalContext,
  ApprovalSubject,
} from '@devastion/lib/permissions';
import { approvalQueue } from '../../extensions/sandbox/approvals/queue.ts';
import { createApprovalState } from '../../extensions/sandbox/approvals/session-state.ts';
import type { SandboxPolicy } from '../../extensions/sandbox/policy.ts';

type Prompt = {
  title: string;
  preview: string;
  answer(approved: boolean): void;
};

function fakeApprover(hasUI = true) {
  const prompts: Array<Prompt> = [];
  const waiters: Array<() => void> = [];
  const approver: ApprovalContext = {
    hasUI,
    ui: {
      confirm: (title, preview) =>
        new Promise<boolean>((resolve) => {
          prompts.push({ title, preview, answer: resolve });
          waiters.splice(0).forEach((wake) => wake());
        }),
    },
  };
  async function nextPrompt(count: number) {
    while (prompts.length < count) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    }
    return prompts[count - 1]!;
  }
  return { approver, prompts, nextPrompt };
}

type Decision = SandboxPolicy['network'];

function queue(
  decisions: { network?: Decision; destructiveCommands?: Decision } = {},
  yolo = false,
) {
  const state = createApprovalState();
  if (yolo) {
    state.enable();
  }
  return approvalQueue(
    {
      network: decisions.network ?? 'ask',
      destructiveCommands: decisions.destructiveCommands ?? 'ask',
    },
    (text) => text.replaceAll('secret-value', '[redacted]'),
    state,
  );
}

const flush = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

describe('approvalQueue', () => {
  it('lets policy denial win over YOLO', async () => {
    const { approver, prompts } = fakeApprover();
    const approve = queue({ destructiveCommands: 'deny' }, true);
    await expect(approve(approver, 'command', 'rm -rf build')).rejects.toThrow(
      'Destructive operation denied by sandbox policy.',
    );
    expect(prompts).toHaveLength(0);
  });

  it('skips the prompt under YOLO only for commands and overwrites', async () => {
    const { approver, prompts } = fakeApprover();
    const approve = queue({}, true);
    await approve(approver, 'command', 'rm -rf build');
    await approve(approver, 'overwrite', 'notes.md');
    expect(prompts).toHaveLength(0);
  });

  it.each<ApprovalSubject>(['restore', 'private_file', 'network'])(
    'still prompts for %s under YOLO',
    async (subject) => {
      const { approver, nextPrompt } = fakeApprover();
      const approve = queue({}, true);
      const result = approve(approver, subject, 'target');
      (await nextPrompt(1)).answer(false);
      await expect(result).rejects.toThrow('declined');
    },
  );

  it('masks the description before showing it', async () => {
    const { approver, nextPrompt } = fakeApprover();
    const approve = queue();
    const result = approve(approver, 'network', 'curl -H secret-value');
    const prompt = await nextPrompt(1);
    expect(prompt.title).toBe('Network access');
    expect(prompt.preview).toBe('curl -H [redacted]');
    prompt.answer(true);
    await result;
  });

  it('accepts a 2,048 character preview and rejects a longer one', async () => {
    const { approver, nextPrompt, prompts } = fakeApprover();
    const approve = queue();
    const atLimit = approve(approver, 'command', 'x'.repeat(2048));
    (await nextPrompt(1)).answer(true);
    await atLimit;
    await expect(
      approve(approver, 'command', 'x'.repeat(2049)),
    ).rejects.toThrow('at most 2,048 characters');
    expect(prompts).toHaveLength(1);
  });

  it('counts escaped control characters toward the preview limit', async () => {
    const { approver, prompts } = fakeApprover();
    const approve = queue();
    // Each U+0007 renders as the five-character escape \u{7}: 410 × 5 = 2,050.
    await expect(
      approve(approver, 'command', '\u0007'.repeat(410)),
    ).rejects.toThrow('at most 2,048 characters');
    expect(prompts).toHaveLength(0);
  });

  it('escapes control and format characters in the preview', async () => {
    const { approver, nextPrompt } = fakeApprover();
    const approve = queue();
    const result = approve(approver, 'command', 'a\u001b[2Jb\u202ec\nd');
    const prompt = await nextPrompt(1);
    expect(prompt.preview).toBe('a\\u{1b}[2Jb\\u{202e}c\nd');
    prompt.answer(true);
    await result;
  });

  it('rejects without an interactive approver', async () => {
    const { approver } = fakeApprover(false);
    const approve = queue();
    await expect(approve(approver, 'command', 'rm -rf build')).rejects.toThrow(
      'requires an interactive approver',
    );
  });

  it('shows one prompt at a time and keeps going after a decline', async () => {
    const { approver, nextPrompt, prompts } = fakeApprover();
    const approve = queue();
    const first = approve(approver, 'command', 'first');
    const second = approve(approver, 'overwrite', 'second');
    const firstPrompt = await nextPrompt(1);
    await flush();
    expect(prompts).toHaveLength(1);
    firstPrompt.answer(false);
    await expect(first).rejects.toThrow('declined');
    const secondPrompt = await nextPrompt(2);
    expect(secondPrompt.preview).toBe('second');
    secondPrompt.answer(true);
    await expect(second).resolves.toBeUndefined();
  });

  it('rejects an already aborted request without prompting', async () => {
    const { approver, prompts } = fakeApprover();
    const approve = queue();
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(
      approve(approver, 'command', 'rm -rf build', controller.signal),
    ).rejects.toThrow('stopped');
    expect(prompts).toHaveLength(0);
  });

  it('rejects an approval that arrives after the signal aborted', async () => {
    const { approver, nextPrompt } = fakeApprover();
    const approve = queue();
    const controller = new AbortController();
    const result = approve(
      approver,
      'command',
      'rm -rf build',
      controller.signal,
    );
    const prompt = await nextPrompt(1);
    controller.abort(new Error('stopped'));
    prompt.answer(true);
    await expect(result).rejects.toThrow('stopped');
  });
});
