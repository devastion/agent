import type { TurnEndEvent } from '@earendil-works/pi-coding-agent';

export type AssistantContent = Extract<
  TurnEndEvent['message'],
  { role: 'assistant' }
>['content'];

// One assistant message is one step: thinking, text and tool calls. Models
// paraphrase their reasoning between attempts, so thinking and text compare
// fuzzily while tool calls must match exactly. Similar reasoning alone never
// counts as a repeat.
export interface StepSignature {
  thinking: string;
  redacted: boolean;
  calls: string;
  text: string;
}

const fuzzyThreshold = 0.85;

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function normalize(text: string) {
  return text.toLowerCase().replaceAll(/\s+/gu, ' ').trim();
}

function bigrams(text: string) {
  const result = new Set<string>();
  for (let index = 0; index + 1 < text.length; index++) {
    result.add(text.slice(index, index + 2));
  }
  return result;
}

function fuzzySimilar(a: string, b: string): boolean {
  const left = bigrams(a);
  const right = bigrams(b);
  if (left.size === 0 && right.size === 0) {
    return a === b;
  }
  let shared = 0;
  for (const pair of left) {
    if (right.has(pair)) {
      shared++;
    }
  }
  const union = left.size + right.size - shared;
  return union > 0 && shared / union >= fuzzyThreshold;
}

export function buildStepSignature(content: AssistantContent): StepSignature {
  const thinking: Array<string> = [];
  const text: Array<string> = [];
  const calls: Array<string> = [];
  let redacted = false;
  for (const block of content) {
    switch (block.type) {
      case 'thinking':
        if (block.redacted) {
          redacted = true;
        } else if (block.thinking) {
          thinking.push(block.thinking);
        }
        break;
      case 'text':
        if (block.text) {
          text.push(block.text);
        }
        break;
      case 'toolCall':
        calls.push(
          `${JSON.stringify(block.name)}\u0000${stableStringify(block.arguments)}`,
        );
        break;
    }
  }
  return {
    thinking: normalize(thinking.join('\n')),
    redacted,
    calls: calls.sort().join('\u0000'),
    text: normalize(text.join('\n')),
  };
}

function signaturesMatch(a: StepSignature, b: StepSignature): boolean {
  if (a.redacted !== b.redacted || a.calls !== b.calls) {
    return false;
  }
  if (!a.redacted && !fuzzySimilar(a.thinking, b.thinking)) {
    return false;
  }
  if (a.text === '' && b.text === '') {
    return true;
  }
  return a.text !== '' && b.text !== '' && fuzzySimilar(a.text, b.text);
}

export function detectLoop(recent: ReadonlyArray<StepSignature>): 1 | 2 | null {
  const [a, b, c, d] = recent.slice(-4);
  const n = recent.length;
  const last = recent[n - 1];
  const previous = recent[n - 2];
  if (last && previous && signaturesMatch(previous, last)) {
    return 1;
  }
  if (a && b && c && d && signaturesMatch(a, c) && signaturesMatch(b, d)) {
    return 2;
  }
  return null;
}

export function loopCorrection(period: 1 | 2): string {
  const pattern = period === 1 ? 'twice in a row' : 'in an A, B, A, B cycle';
  return `STOP: you have repeated the same step ${pattern} with no progress. Repeating it will not produce new information. Use different tools or arguments, or state in plain text what is blocking you.`;
}
