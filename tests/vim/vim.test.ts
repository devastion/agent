import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isRecord } from '@devastion/lib';
import { beforeAll, describe, expect, test } from 'vite-plus/test';

import { parseState } from '../harness/notation.ts';
import { vim } from '../harness/vim.ts';
import { cases } from './cases.ts';
import type { Case } from './cases.ts';
import { divergences } from './divergences.ts';
import type { Divergence } from './divergences.ts';

interface Outcome extends Case {
  expected: string | undefined;
  actual: string;
  rule: Divergence | undefined;
}

const recorded: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, 'golden.json'), 'utf8'),
);
const golden =
  isRecord(recorded) && isRecord(recorded['cases']) ? recorded['cases'] : {};

function expectation({ state, keys }: Case) {
  const group = golden[state];
  const value = isRecord(group) ? group[keys] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function sameText(expected: string, actual: string) {
  try {
    return parseState(expected).text === parseState(actual).text;
  } catch {
    return false;
  }
}

const show = (value: string) => JSON.stringify(value);
const outcomes: Array<Outcome> = [];

beforeAll(async () => {
  for (const entry of cases) {
    const expected = expectation(entry);
    const { state: actual } = await vim(entry.state, entry.keys);
    const rule =
      expected === undefined || expected === actual
        ? undefined
        : divergences.find(
            ({ keys, state, cursor }) =>
              keys.test(entry.keys) &&
              (!state || state.test(entry.state)) &&
              (!cursor || sameText(expected, actual)),
          );
    outcomes.push({ ...entry, expected, actual, rule });
  }
});

describe('the prompt against Neovim', () => {
  test('every case is recorded', () => {
    const missing = outcomes
      .values()
      .filter(({ expected }) => expected === undefined)
      .map(({ keys, state }) => `${keys} on ${show(state)}`)
      .toArray();
    const count = Object.values(golden).reduce<number>(
      (sum, group) => sum + (isRecord(group) ? Object.keys(group).length : 0),
      0,
    );
    expect(
      missing,
      'Update golden.json from Neovim when the case list changes.',
    ).toEqual([]);
    expect(
      count,
      'Update golden.json from Neovim when the case list changes.',
    ).toBe(cases.length);
  });

  test.for([...new Set(cases.map(({ buffer }) => buffer))])(
    'agrees on the %s buffer',
    (buffer) => {
      const differing = outcomes
        .values()
        .filter(
          (outcome) =>
            outcome.buffer === buffer &&
            outcome.expected !== undefined &&
            outcome.expected !== outcome.actual &&
            !outcome.rule,
        )
        .map(
          ({ keys, state, expected = '', actual }) =>
            `${keys} on ${show(state)}: Neovim ${show(expected)}, prompt ${show(actual)}`,
        )
        .toArray();
      expect(differing).toEqual([]);
    },
  );

  test('known differences stay as they are', async () => {
    const sections = divergences.map((rule) => {
      const states = Map.groupBy(
        outcomes.filter((outcome) => outcome.rule === rule),
        ({ state }) => state,
      );
      const groups = [...states].map(([state, group]) =>
        [
          `on ${show(state)}`,
          ...group.map(
            ({ keys, expected = '', actual }) =>
              `  ${keys}\n    Neovim ${show(expected)}\n    prompt ${show(actual)}`,
          ),
        ].join('\n'),
      );
      return [`# ${rule.reason}`, ...groups].join('\n\n');
    });
    await expect(`${sections.join('\n\n\n')}\n`).toMatchFileSnapshot(
      'known-differences.txt',
    );
  });

  test('every rule still matches a difference', () => {
    const used = new Set(outcomes.map(({ rule }) => rule));
    expect(
      divergences.filter((rule) => !used.has(rule)).map(({ reason }) => reason),
    ).toEqual([]);
  });
});
