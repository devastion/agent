import { describe, expect, test, vi } from 'vite-plus/test';

import { samples } from '@devastion/lib/ui';

import { build, glyphSets, plain, problems, title } from './harness.ts';

const named = samples.map((sample) => ({ name: title(sample), sample }));
const interactive = named.filter(
  ({ sample }) => build(sample).component.handleInput,
);
const widths = Array.from({ length: 201 }, (_, width) => width);

describe.for(glyphSets)('with %s glyphs', (set) => {
  test.for(named)('$name fits every width', ({ sample }) => {
    vi.stubEnv('PI_GLYPHS', set);
    const found = widths.flatMap((width) =>
      problems(build(sample).component.render(width), width).map(
        (problem) => `at ${width} columns, ${problem}`,
      ),
    );
    expect(found.slice(0, 5)).toEqual([]);
  });
});

describe('with ascii glyphs', () => {
  test.for(named.filter(({ sample }) => !sample.unicode))(
    '$name draws nothing outside ASCII',
    ({ sample }) => {
      vi.stubEnv('PI_GLYPHS', 'ascii');
      const text = [0, 20, 40, 80, 120]
        .flatMap((width) => plain(build(sample).component.render(width)))
        .join('\n');
      expect(
        text.split('').filter((char) => char.charCodeAt(0) > 0x7f),
      ).toEqual([]);
    },
  );
});

describe('rendering', () => {
  test.for(named)('$name draws the same lines twice', ({ sample }) => {
    for (const width of [0, 30, 80, 200]) {
      const { component } = build(sample);
      expect(component.render(width)).toEqual(component.render(width));
    }
  });

  test.for(interactive)('$name stays within its rows', ({ sample }) => {
    for (const rows of [1, 8, 12, 24, 40]) {
      for (const width of [20, 80, 160]) {
        const { length } = build(sample, rows).component.render(width);
        expect(length, `${rows} rows, ${width} columns`).toBeLessThanOrEqual(
          rows,
        );
      }
    }
  });
});
