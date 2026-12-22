import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { shortcutPopup, withGlyphs } from '@devastion/lib/ui';
import { expect, test } from 'vite-plus/test';
import { prefixed } from '../../extensions/editor/shortcut-help.ts';
import { glyphSets, theme } from '../../lib/tests/ui/harness.ts';

test.each(glyphSets)(
  'prefix hints fit available terminal cells with %s glyphs',
  (set) => {
    withGlyphs(set, () => {
      for (const prefix of ['Space', 'g'] as const) {
        for (const width of [22, 30, 44, 65, 66, 72, 100]) {
          for (const rows of [6, 12, 18, 30]) {
            const lines = shortcutPopup(
              theme,
              prefix,
              prefixed(prefix),
              width,
              rows,
            );
            expect(lines.length).toBeLessThanOrEqual(rows);
            for (const line of lines) {
              expect(visibleWidth(line)).toBe(width);
            }
          }
        }
        const full = stripTerminalSequences(
          shortcutPopup(theme, prefix, prefixed(prefix), 72, 18).join('\n'),
        );
        expect(full).toContain(
          prefix === 'g' ? 'Latest error' : 'Find a shortcut',
        );
        expect(full).toContain('Draft');
        expect(full).not.toContain('All shortcuts');
        expect(full).not.toContain('Browse transcript cells');
        const footer = stripTerminalSequences(
          shortcutPopup(theme, prefix, prefixed(prefix), 44, 8).at(-1) ?? '',
        );
        expect(footer).toContain('Esc  Cancel');
        expect(footer).not.toContain('Space ?');
        if (prefix === 'Space') {
          expect(footer).toContain('?  All shortcuts');
        } else {
          expect(footer).not.toContain('All shortcuts');
        }
      }
    });
  },
);
