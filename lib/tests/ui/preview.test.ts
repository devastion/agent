import { describe, expect, it } from 'vite-plus/test';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';

import {
  createPreview,
  glyphs,
  glyphSetNames,
  withGlyphs,
} from '@devastion/lib/ui';

import { createTui, keys, theme } from './harness.ts';

describe('createPreview', () => {
  it('renders the first sample, advances state, and closes on cancel', () => {
    let closed = 0;
    const view = createPreview(
      {
        theme,
        keys,
        tui: createTui(24),
        rows: () => 24,
        terminal: () => ({ columns: 80, rows: 24 }),
        redraw() {},
      },
      () => {
        closed += 1;
      },
    );
    const plain = (width: number) =>
      view.render(width).map(stripTerminalSequences).join('\n');

    expect(plain(80)).toContain('Frame');
    view.handleInput?.('s');
    expect(plain(80)).toContain('Centred content');
    view.handleInput?.('\u001b[B');
    expect(plain(80)).toContain('12.5%');
    view.handleInput?.('\u001b[A');
    expect(plain(80)).toContain('Frame');
    expect(plain(80)).toContain('A titled box.');
    view.handleInput?.('\u001b');
    expect(closed).toBe(1);
  });

  it('changes the selected width without exceeding the terminal width', () => {
    const view = createPreview(
      {
        theme,
        keys,
        tui: createTui(24),
        rows: () => 24,
        terminal: () => ({ columns: 80, rows: 24 }),
        redraw() {},
      },
      () => {},
    );
    const plain = (width: number) =>
      view.render(width).map(stripTerminalSequences).join('\n');

    expect(plain(160)).toContain('80 cols');
    view.handleInput?.('l');
    expect(plain(160)).toContain('120 cols');
    view.handleInput?.('h');
    expect(plain(20)).not.toContain('80 cols');
    for (const line of view.render(20)) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(20);
    }
  });

  it('starts on a requested component and keeps glyph selection local', () => {
    const view = createPreview(
      {
        theme,
        keys,
        tui: createTui(24),
        rows: () => 24,
        terminal: () => ({ columns: 80, rows: 24 }),
        redraw() {},
      },
      () => {},
      'Meter',
    );

    expect(view.render(80).map(stripTerminalSequences).join('\n')).toContain(
      'Meter',
    );
    const steps =
      (glyphSetNames.indexOf('ascii') -
        glyphSetNames.indexOf(glyphs().set) +
        glyphSetNames.length) %
      glyphSetNames.length;
    for (let index = 0; index < steps; index += 1) {
      view.handleInput?.('g');
    }
    const ascii = view.render(80).map(stripTerminalSequences).join('');
    expect(
      ascii.split('').every((character) => character.charCodeAt(0) < 128),
    ).toBe(true);
    expect(withGlyphs('unicode', () => glyphs().set)).toBe('unicode');
  });
});
