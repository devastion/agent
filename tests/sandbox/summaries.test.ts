import { exactRedactor } from '../../extensions/sandbox/redactor.ts';
import type {
  SessionBeforeCompactEvent,
  SessionBeforeTreeEvent,
  SessionEntry,
} from '@earendil-works/pi-coding-agent';
import { expect, test } from 'vite-plus/test';
import {
  redactBranchSummary,
  redactCompaction,
} from '../../extensions/sandbox/summaries.ts';

const secret = 'fixture-summary-secret';
const redactor = exactRedactor([secret]);

function compaction(customInstructions?: string): SessionBeforeCompactEvent {
  const message = { role: 'user', content: secret, timestamp: 0 } as const;
  return {
    type: 'session_before_compact',
    reason: 'manual',
    signal: new AbortController().signal,
    willRetry: false,
    branchEntries: [],
    ...(customInstructions === undefined ? null : { customInstructions }),
    preparation: {
      firstKeptEntryId: 'entry',
      messagesToSummarize: [message],
      turnPrefixMessages: [message],
      previousSummary: secret,
      isSplitTurn: true,
      tokensBefore: 100,
      fileOps: { read: new Set(), written: new Set(), edited: new Set() },
      settings: { enabled: true, reserveTokens: 100, keepRecentTokens: 100 },
    },
  };
}

function branch(
  entries: Array<SessionEntry>,
  customInstructions: string,
): SessionBeforeTreeEvent {
  return {
    type: 'session_before_tree',
    signal: new AbortController().signal,
    preparation: {
      targetId: 'target',
      oldLeafId: 'entry',
      commonAncestorId: null,
      entriesToSummarize: entries,
      customInstructions,
      userWantsSummary: true,
    },
  };
}

test('masks all compaction text and cancels if Pi cannot replace the instructions', () => {
  const denied = compaction(`Include ${secret}`);
  expect(redactCompaction(redactor, denied)).toEqual({ cancel: true });

  const allowed = compaction('Keep decisions');
  expect(redactCompaction(redactor, allowed)).toBeUndefined();
  expect(allowed.customInstructions).toBe('Keep decisions');
  expect(allowed.preparation.messagesToSummarize[0]).toMatchObject({
    content: '[REDACTED:EXACT]',
  });
  expect(allowed.preparation.turnPrefixMessages[0]).toMatchObject({
    content: '[REDACTED:EXACT]',
  });
  expect(allowed.preparation.previousSummary).toBe('[REDACTED:EXACT]');
});

test('updates the shared branch-summary array and leaves stored entries intact', () => {
  const original = {
    type: 'message',
    id: 'entry',
    parentId: null,
    timestamp: new Date(0).toISOString(),
    message: { role: 'user', content: secret, timestamp: 0 },
  } satisfies SessionEntry;
  const entries = [original];
  const event = branch(entries, `Focus on ${secret}`);
  expect(redactBranchSummary(redactor, event)).toEqual({
    customInstructions: 'Focus on [REDACTED:EXACT]',
  });
  expect(entries[0]).toMatchObject({
    message: { content: '[REDACTED:EXACT]' },
  });
  expect(original.message.content).toBe(secret);
});

test('masks a configured secret in a summary field name', () => {
  const event = branch(
    [
      {
        type: 'custom_message',
        id: 'entry',
        parentId: null,
        timestamp: new Date(0).toISOString(),
        customType: 'fixture',
        content: 'plain text',
        details: { [secret]: 'value' },
        display: true,
      },
    ],
    'Keep decisions',
  );
  expect(redactBranchSummary(redactor, event)).toEqual({
    customInstructions: 'Keep decisions',
  });
  expect(event.preparation.entriesToSummarize[0]).toMatchObject({
    details: { [redactor.mask(secret)]: 'value' },
  });
  event.preparation.userWantsSummary = false;
  expect(redactBranchSummary(redactor, event)).toBeUndefined();
});
