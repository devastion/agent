import type { PromptEditor } from './adapter.ts';
import type { Snapshot } from './operations.ts';

const undoLimit = 200;

/** Keeps the drafts that `u` and `ctrl+r` move between. */
export function createUndo(prompt: PromptEditor) {
  const undo: Array<Snapshot> = [];
  const redo: Array<Snapshot> = [];

  return {
    remember(before: Snapshot, after: string) {
      if (before.value !== after) {
        undo.push(before);
        if (undo.length > undoLimit) {
          undo.shift();
        }
        redo.length = 0;
      }
    },
    step(direction: 'undo' | 'redo', count: number) {
      const [from, to] = direction === 'undo' ? [undo, redo] : [redo, undo];
      for (let n = 0; n < count; n++) {
        const record = from.pop();
        if (!record) {
          break;
        }
        to.push(prompt.snapshot());
        prompt.replace(record.value, record.offset);
      }
    },
    previous: () => undo.at(-1),
    next: () => redo.at(-1),
    clear() {
      undo.length = 0;
      redo.length = 0;
    },
  };
}
