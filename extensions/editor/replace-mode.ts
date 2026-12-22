import { printable } from '@devastion/lib/ui';
import { matchesKey } from '@earendil-works/pi-tui';
import type { PromptEditor } from './adapter.ts';
import { splice } from './operations.ts';
import type { Snapshot } from './operations.ts';
import { Text } from './text.ts';

/** Overwrites characters after `R` until the user presses Escape. */
export function replaceMode(
  prompt: PromptEditor,
  cursor: (text: Text, at: number) => void,
  finished: (before: Snapshot, after: string) => void,
) {
  let before: Snapshot | undefined;

  return {
    start(text: Text, at: number) {
      before = { value: text.value, offset: at };
      prompt.mode = 'REPLACE';
      prompt.redraw();
    },
    reset() {
      before = undefined;
    },
    /** Returns whether REPLACE mode was active and took the key. */
    handle(data: string, text: Text, at: number) {
      if (!before) {
        return false;
      }
      if (matchesKey(data, 'escape')) {
        if (at !== before.offset) {
          cursor(text, text.step(at, -1));
        }
        finished(before, text.value);
        before = undefined;
        prompt.mode = 'NORMAL';
        prompt.redraw();
        return true;
      }
      const character = printable(data);
      if (character) {
        const end = Math.min(
          text.bounds(text.line(at)).end,
          text.step(at, new Text(character).cells.length),
        );
        prompt.replace(
          splice(text.value, at, end, character),
          at + character.length,
        );
      }
      return true;
    },
  };
}
