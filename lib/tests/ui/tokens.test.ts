import { describe, expect, test, vi } from 'vite-plus/test';

import {
  breakpoints,
  glyphs,
  usageLevels,
  withGlyphs,
} from '@devastion/lib/ui';

describe('withGlyphs', () => {
  test('overrides glyphs() only inside the call', () => {
    vi.stubEnv('PI_GLYPHS', 'nerd');
    expect(withGlyphs('ascii', () => glyphs().set)).toBe('ascii');
    expect(glyphs().set).toBe('nerd');
  });

  test('restores the previous set when the call throws', () => {
    vi.stubEnv('PI_GLYPHS', 'unicode');
    expect(() =>
      withGlyphs('ascii', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(glyphs().set).toBe('unicode');
  });

  test('an explicit environment ignores the override', () => {
    expect(
      withGlyphs('ascii', () => glyphs({ PI_GLYPHS: 'unicode' }).set),
    ).toBe('unicode');
  });

  test('nested overrides restore the outer set', () => {
    expect(
      withGlyphs('ascii', () => [
        withGlyphs('unicode', () => glyphs().set),
        glyphs().set,
      ]),
    ).toEqual(['unicode', 'ascii']);
  });
});

describe('glyph sets', () => {
  test.for(['nerd', 'unicode', 'ascii'] as const)(
    'the %s set draws a frame corner',
    (set) => {
      expect(withGlyphs(set, () => glyphs().corner.topLeft)).not.toBe('');
    },
  );
});

describe('thresholds', () => {
  test('usage warns at 75 percent and errors at 90 percent', () => {
    expect(usageLevels).toEqual({ warning: 75, error: 90 });
  });

  test('icons hide below 56 columns and the frame compacts below 32', () => {
    expect(breakpoints).toEqual({ icons: 56, framed: 32 });
  });
});
