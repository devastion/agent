import type { Theme } from '@earendil-works/pi-coding-agent';
import type {
  Component,
  KeybindingsManager,
  TUI,
} from '@earendil-works/pi-tui';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';

import {
  center,
  cleanText,
  columns,
  displayLabel,
  fit,
  frame,
  glyphs,
  hardWrap,
  hud,
  joinFitting,
  meter,
  middle,
  outcomeStatus,
  overlay,
  overlaySizes,
  pad,
  ruleLine,
  ruleRoom,
  scrollOffset,
  scrollThumb,
  sliceCells,
  split,
  spread,
  statusMark,
  styles,
  usageTone,
  withGlyphs,
} from '@devastion/lib/ui';
import type {
  Column,
  OverlayHost,
  OverlayView,
  Segment,
} from '@devastion/lib/ui';

import { glyphSets, keys, problems, theme, createTui } from './harness.ts';

const tui: TUI = createTui(24);

const noop = () => undefined;

function host(mode: 'tui' | 'print' = 'tui') {
  const opened: Array<OverlayView | Promise<Component>> = [];
  const notices: Array<string> = [];
  const value: OverlayHost = {
    mode,
    ui: {
      custom<T>(
        factory: (
          tui: TUI,
          theme: Theme,
          keybindings: KeybindingsManager,
          done: (result: T) => void,
        ) => Component | Promise<Component>,
      ): Promise<T> {
        return new Promise<T>((resolve) => {
          opened.push(factory(tui, theme, keys, resolve));
        });
      },
      notify(message: string) {
        notices.push(message);
      },
    },
  };
  return { value, opened, notices };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('frame', () => {
  test.for([1, 6, 7, 8, 20, 32, 80, 120, 200])(
    'keeps its borders and fits %i columns',
    (width) => {
      const lines = frame(
        theme,
        width,
        ['a row with a long body that will not fit the frame', 'second'],
        {
          title: 'A long title that goes past the frame width',
          badge: 'badge',
          footer: 'footer text',
        },
      );
      expect(problems(lines, width)).toEqual([]);
      if (width >= 7) {
        for (const line of lines) {
          expect(visibleWidth(line)).toBe(width);
        }
      }
    },
  );

  test('draws the ascii glyph set without non-ASCII characters', () => {
    const lines = withGlyphs('ascii', () =>
      frame(theme, 40, ['row'], { title: 'Title', footer: 'Footer' }),
    );
    const text = stripTerminalSequences(lines.join('\n'));
    expect(text.split('').filter((char) => char.charCodeAt(0) > 0x7f)).toEqual(
      [],
    );
  });
});

describe('status and usage', () => {
  test('usage tones are normal below 75, warning from 75 and error from 90', () => {
    expect(usageTone(74)).toBe('success');
    expect(usageTone(75)).toBe('warning');
    expect(usageTone(90)).toBe('error');
  });

  test('a missing or non-finite usage value is muted', () => {
    expect(usageTone(undefined)).toBe('muted');
    expect(usageTone(Number.NaN)).toBe('muted');
  });

  test('every status has a mark that does not depend on the clock', () => {
    for (const status of [
      'running',
      'done',
      'failed',
      'cancelled',
      'skipped',
      'incomplete',
    ] as const) {
      expect(statusMark(theme, status, 0)).toBe(statusMark(theme, status, 0));
    }
  });
});

describe('meter', () => {
  test('clamps values outside 0 to 1', () => {
    expect(visibleWidth(meter(10, 2))).toBe(10);
    expect(meter(10, -1)).toBe(meter(10, 0));
    expect(meter(10, 5)).toBe(meter(10, 1));
  });

  test('treats NaN and undefined as empty', () => {
    expect(meter(10, Number.NaN)).toBe(meter(10, 0));
    expect(meter(10, undefined)).toBe(meter(10, 0));
  });
});

describe('scrolling', () => {
  test('the thumb is absent when every row fits', () => {
    expect(scrollThumb({ rows: 10, offset: 0, total: 10 })).toBeUndefined();
  });

  test('the thumb is present when rows overflow', () => {
    expect(scrollThumb({ rows: 5, offset: 0, total: 50 })).toBeDefined();
  });
});

describe('text cells', () => {
  test('fit never returns more cells than the width', () => {
    for (const width of [0, 1, 5, 40]) {
      expect(visibleWidth(fit('x'.repeat(100), width))).toBeLessThanOrEqual(
        width,
      );
    }
  });

  test('sliceCells closes a style that is open at the cut', () => {
    const styled = styles(theme).accent('abcdefghijklmnop');
    const cut = sliceCells(styled, 0, 4);
    expect(stripTerminalSequences(cut)).toBe('abcd');
    expect(cut.endsWith('\u001b[0m')).toBe(true);
  });

  test('sliceCells resets background, blink and conceal before adjacent text', () => {
    const cut = sliceCells('\u001b[41;5;8mabcdef\u001b[0m', 0, 3);
    expect(`${cut}plain`).toBe('\u001b[41;5;8mabc\u001b[0mplain');
  });
});

describe('overlay presets', () => {
  test('the four presets exist with their documented sizes', () => {
    expect(overlaySizes.dialog).toMatchObject({ width: '70%', height: 75 });
    expect(overlaySizes.prompt).toMatchObject({ width: '70%', height: 40 });
    expect(overlaySizes.viewer).toMatchObject({ width: '90%', height: 85 });
    expect(overlaySizes.picker).toMatchObject({ width: '90%', height: 75 });
  });
});

describe('overlay', () => {
  test('outside the TUI it resolves with the fallback at once', async () => {
    const fake = host('print');
    const value = await overlay(
      fake.value,
      { size: overlaySizes.prompt, fallback: 'fallback' },
      () => ({ render: () => [], invalidate() {} }),
    );
    expect(value).toBe('fallback');
    expect(fake.opened).toEqual([]);
  });

  test('an already aborted signal resolves with the fallback', async () => {
    const fake = host();
    const controller = new AbortController();
    controller.abort();
    const value = await overlay(
      fake.value,
      {
        size: overlaySizes.prompt,
        fallback: 'fallback',
        signal: controller.signal,
      },
      () => ({ render: () => [], invalidate() {} }),
    );
    expect(value).toBe('fallback');
  });

  test('an abort while open resolves with the fallback', async () => {
    const fake = host();
    const controller = new AbortController();
    const pending = overlay(
      fake.value,
      {
        size: overlaySizes.prompt,
        fallback: 'fallback',
        signal: controller.signal,
      },
      () => ({ render: () => [], invalidate() {} }),
    );
    controller.abort();
    await expect(pending).resolves.toBe('fallback');
  });

  test('a timeout resolves with the fallback', async () => {
    vi.useFakeTimers();
    const fake = host();
    const pending = overlay(
      fake.value,
      { size: overlaySizes.prompt, fallback: 'fallback', timeout: 50 },
      () => ({ render: () => [], invalidate() {} }),
    );
    vi.advanceTimersByTime(50);
    await expect(pending).resolves.toBe('fallback');
  });

  test('forwards mouse input and live key-release preferences', async () => {
    const fake = host();
    const view = {
      render: () => [],
      invalidate() {},
      wantsKeyRelease: false,
      handleMouse() {
        this.wantsKeyRelease = true;
        return { handled: true };
      },
    };
    const controller = new AbortController();
    const pending = overlay(
      fake.value,
      { size: overlaySizes.prompt, fallback: false, signal: controller.signal },
      () => view,
    );
    const proxy = await fake.opened[0];
    expect(proxy?.wantsKeyRelease).toBe(false);
    expect(
      proxy?.handleMouse?.({
        type: 'click',
        button: 'left',
        x: 0,
        y: 0,
        screenX: 0,
        screenY: 0,
        width: 10,
        height: 5,
        shift: false,
        alt: false,
        ctrl: false,
      }),
    ).toEqual({ handled: true });
    expect(view.wantsKeyRelease).toBe(true);
    expect(proxy?.wantsKeyRelease).toBe(true);
    controller.abort();
    await pending;
  });

  test('disposes once when the host unmounts before settlement', async () => {
    const fake = host();
    const dispose = vi.fn();
    let close: () => void = noop;
    const pending = overlay(
      fake.value,
      { size: overlaySizes.prompt, fallback: false },
      (_env, done) => {
        close = () => {
          done(true);
        };
        return { render: () => [], invalidate() {}, dispose };
      },
    );
    const proxy: OverlayView | undefined = await fake.opened[0];
    proxy?.dispose?.();
    expect(dispose).toHaveBeenCalledTimes(1);
    close();
    await expect(pending).resolves.toBe(false);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test('disposes the view when done is called during construction', async () => {
    const fake = host();
    const dispose = vi.fn();
    const pending = overlay<string>(
      fake.value,
      { size: overlaySizes.prompt, fallback: 'fallback' },
      (_env, done) => {
        done('chosen');
        return { render: () => [], invalidate() {}, dispose };
      },
    );
    await expect(pending).resolves.toBe('chosen');
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('hud', () => {
  test('notifies once when Pi disposes without settling the promise', async () => {
    const fake = host();
    const closed = vi.fn();
    const dispose = vi.fn();
    const close = hud(
      fake.value,
      { width: '30%', height: 20, anchor: 'top-right', closed },
      () => ({ render: () => [], invalidate() {}, dispose }),
    );
    const proxy: OverlayView | undefined = await fake.opened[0];
    proxy?.dispose?.();
    expect(closed).toHaveBeenCalledTimes(1);
    close();
    proxy?.dispose?.();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  test('stays open until close is called', async () => {
    const fake = host();
    let close: () => void = noop;
    const closed = vi.fn();
    hud(
      fake.value,
      { width: '30%', height: 20, anchor: 'top-right', closed },
      (_env, closeHud) => {
        close = closeHud;
        return { render: () => [], invalidate() {} };
      },
    );
    expect(closed).not.toHaveBeenCalled();
    close();
    await vi.waitFor(() => {
      expect(closed).toHaveBeenCalledTimes(1);
    });
  });
});

describe('glyph environment', () => {
  test('glyphs() reads PI_GLYPHS when no override is set', () => {
    vi.stubEnv('PI_GLYPHS', 'ascii');
    expect(glyphs().set).toBe('ascii');
  });
});

describe('labels', () => {
  test('displayLabel replaces bidi controls with spaces', () => {
    expect(displayLabel('a\u202Eb')).toBe('a b');
  });

  test('cleanText keeps newlines and tabs and drops other control characters', () => {
    expect(cleanText('a\r\nb\tc\u0007d')).toBe('a\nb\tcd');
  });
});

describe('layout helpers', () => {
  test('pad and center place text within the width', () => {
    expect(pad('ab', 5)).toBe('ab   ');
    expect(center('ab', 6)).toBe('  ab');
    expect(center('ab', 6, true)).toBe('  ab  ');
  });

  test('spread puts the right text at the far edge and falls back to padding', () => {
    expect(spread('left', 'right', 20)).toBe(`left${' '.repeat(11)}right`);
    expect(visibleWidth(spread('left', 'right', 2))).toBe(2);
  });

  test('middle keeps both ends and never exceeds the width', () => {
    const cut = middle('abcdefghij', 7);
    expect(visibleWidth(cut)).toBeLessThanOrEqual(7);
    expect(cut.startsWith('a')).toBe(true);
    expect(cut.endsWith('j')).toBe(true);
  });

  test('hardWrap breaks a line into rows no wider than the width', () => {
    const rows = hardWrap('abcdefgh', 3);
    expect(rows).toEqual(['abc', 'def', 'gh']);
  });

  test('hardWrap preserves indentation, spaces at wrap points, and wide characters', () => {
    expect(hardWrap('  abc  def ', 3)).toEqual(['  a', 'bc ', ' de', 'f ']);
    expect(hardWrap('a界 b', 2)).toEqual(['a', '界', ' b']);
  });

  test('hardWrap preserves ANSI styles and hyperlinks across cell boundaries', () => {
    const link = '\u001b]8;;https://example.org\u001b\\';
    const end = '\u001b]8;;\u001b\\';
    const rows = hardWrap(`${link}\u001b[31mabcdef\u001b[0m${end}`, 3);
    expect(rows.map(stripTerminalSequences)).toEqual(['abc', 'def']);
    expect(rows.every((row) => row.includes('\u001b[31m'))).toBe(true);
    expect(rows.join('').split('\u001b]').length - 1).toBe(4);
    expect(rows.every((row) => visibleWidth(row) <= 3)).toBe(true);
  });

  test.for(glyphSets)('joinFitting clips the last %s segment', (set) => {
    withGlyphs(set, () => {
      const keep = { text: 'abcdefgh', priority: 1 };
      for (const width of [0, 1, 3, 5]) {
        for (const parts of [[keep], [{ text: 'drop' }, keep]]) {
          const result = joinFitting(parts, width, ' ');
          expect(result).toBe(fit(keep.text, width));
          expect(visibleWidth(result)).toBeLessThanOrEqual(width);
        }
      }
    });
  });

  test('joinFitting drops low-priority segments that do not fit', () => {
    const segments: Array<Segment> = [
      { text: 'keep this', priority: 9 },
      { text: 'a long optional segment', priority: 0 },
    ];
    const line = joinFitting(segments, 12, ' · ');
    expect(line).toContain('keep this');
    expect(visibleWidth(line)).toBeLessThanOrEqual(12);
  });

  test('split divides the room after the gap by the ratio', () => {
    expect(split(20, 0.5, 2)).toEqual([9, 9]);
  });

  test('columns pads each part to its width and joins the rows', () => {
    const parts: Array<Column> = [
      { lines: ['a', 'b'], width: 3 },
      { lines: ['x'], width: 2 },
    ];
    expect(columns(parts, '|')).toEqual(['a  |x ', 'b  |  ']);
  });
});

describe('frame helpers', () => {
  test('ruleRoom leaves room for the labels', () => {
    expect(ruleRoom(40, 1)).toBe(35);
    expect(ruleRoom(40, 2)).toBe(31);
  });

  test('ruleLine fills exactly the width and shows its label', () => {
    const line = ruleLine(theme, 40, { left: 'Section' });
    expect(visibleWidth(line)).toBe(40);
    expect(stripTerminalSequences(line)).toContain('Section');
  });
});

describe('scrolling helpers', () => {
  test('scrollOffset keeps a selected row below the window in view', () => {
    expect(scrollOffset(0, 9, 5, 20)).toBe(5);
  });

  test('scrollOffset leaves the window alone when the row is visible', () => {
    expect(scrollOffset(5, 6, 5, 20)).toBe(5);
  });
});

describe('status mapping', () => {
  test.for([
    ['running', 'running'],
    ['ok', 'done'],
    ['cancelled', 'cancelled'],
    ['not_executed', 'skipped'],
    ['incomplete', 'incomplete'],
    ['anything else', 'failed'],
  ] as const)('outcome %s maps to %s', ([outcome, status]) => {
    expect(outcomeStatus(outcome)).toBe(status);
  });
});
