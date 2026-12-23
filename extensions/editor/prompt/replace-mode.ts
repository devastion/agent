import { printableKeyText } from '@devastion/lib/ui';
import { matchesKey } from '@earendil-works/pi-tui';
import type { PromptEditor } from './pi-adapter.ts';
import { splice } from '../vim/operations.ts';
import type { Snapshot } from '../vim/operations.ts';
import { Text } from '../vim/text-buffer.ts';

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
      const character = printableKeyText(data);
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
