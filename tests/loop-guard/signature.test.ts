import { describe, expect, it } from 'vite-plus/test';
import {
  buildStepSignature,
  detectLoop,
  stableStringify,
} from '../../extensions/loop-guard/signature.ts';
import type { AssistantContent } from '../../extensions/loop-guard/signature.ts';

const reasoning =
  'The test still fails, so I will run the focused test file again and read the assertion output carefully before changing anything.';

function step(
  thinking: string,
  call?: { name: string; arguments: Record<string, string> },
  redacted = false,
) {
  const content: AssistantContent = [
    { type: 'thinking', thinking, ...(redacted ? { redacted: true } : null) },
  ];
  if (call) {
    content.push({ type: 'toolCall', id: String(Math.random()), ...call });
  }
  return buildStepSignature(content);
}

const test = { name: 'bash', arguments: { command: 'vp test run a.test.ts' } };
const read = { name: 'read', arguments: { path: 'a.ts' } };

describe('detectLoop', () => {
  it('detects the same step twice in a row', () => {
    expect(detectLoop([step(reasoning, test), step(reasoning, test)])).toBe(1);
  });

  it('detects an A, B, A, B cycle', () => {
    const a = step(reasoning, test);
    const b = step('Now read the source file to compare.', read);
    expect(detectLoop([a, b, a, b])).toBe(2);
  });

  it('ignores the same tool with different arguments', () => {
    expect(
      detectLoop([
        step(reasoning, test),
        step(reasoning, {
          name: 'bash',
          arguments: { command: 'vp test run b.test.ts' },
        }),
      ]),
    ).toBeNull();
  });

  it('matches a light paraphrase of the same reasoning', () => {
    const paraphrase = reasoning.replace('carefully', 'closely');
    expect(detectLoop([step(reasoning, test), step(paraphrase, test)])).toBe(1);
  });

  it('ignores unrelated reasoning before the same call', () => {
    expect(
      detectLoop([
        step(reasoning, test),
        step('I fixed the import, so a rerun should now pass.', test),
      ]),
    ).toBeNull();
  });

  it('does not match redacted and visible thinking', () => {
    expect(
      detectLoop([step(reasoning, test), step('', test, true)]),
    ).toBeNull();
  });
});

describe('stableStringify', () => {
  it('ignores key order', () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(
      stableStringify({ a: [{ c: 3, d: 2 }], b: 1 }),
    );
  });
});
