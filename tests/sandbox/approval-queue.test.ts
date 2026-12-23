import { expect, test, vi } from 'vite-plus/test';
import { approvalQueue } from '../../extensions/sandbox/approval-queue.ts';
import { createApprovalState } from '../../extensions/sandbox/approval-state.ts';

test('YOLO approves only eligible asks and never overrides policy denial', async () => {
  const state = createApprovalState();
  const confirm = vi.fn(async () => true);
  const approver = { hasUI: true, ui: { confirm } };
  const approve = approvalQueue(
    { network: 'ask', destructiveCommands: 'ask' },
    (text) => text,
    state,
  );
  state.enable();
  await approve(approver, 'command', 'rm -rf fixture');
  await approve(approver, 'overwrite', 'write fixture');
  await approve(approver, 'network', 'curl fixture');
  await approve(approver, 'restore', 'restore fixture');
  expect(confirm).toHaveBeenCalledTimes(2);
  const denied = approvalQueue(
    { network: 'deny', destructiveCommands: 'deny' },
    (text) => text,
    state,
  );
  await expect(denied(approver, 'command', 'rm fixture')).rejects.toThrow(
    'denied by sandbox policy',
  );
  expect(confirm).toHaveBeenCalledTimes(2);
});

test('queued decisions read current state and recover after errors', async () => {
  const state = createApprovalState();
  const confirm = vi.fn(async () => false);
  const queue = approvalQueue(
    { network: 'allow', destructiveCommands: 'ask' },
    (text) => text,
    state,
  );
  const approver = { hasUI: true, ui: { confirm } };
  const pending = queue(approver, 'command', 'first');
  state.enable();
  await expect(pending).resolves.toBeUndefined();
  state.disable();
  await expect(queue(approver, 'command', 'second')).rejects.toThrow(
    'declined',
  );
  expect(confirm).toHaveBeenCalledOnce();
});

test('approval state is independent and resets when its session starts', () => {
  const state = createApprovalState();
  const other = createApprovalState();
  state.enable();
  expect(state.enabled).toBe(true);
  expect(other.enabled).toBe(false);
  state.reset();
  expect(state.enabled).toBe(false);
});
