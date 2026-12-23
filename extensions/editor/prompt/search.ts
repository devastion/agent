import { printableKeyText, dropLastGrapheme } from '@devastion/lib/ui';
import { matchesKey } from '@earendil-works/pi-tui';
import type { PromptEditor } from './pi-adapter.ts';
import type { Text } from '../vim/text-buffer.ts';
import { search } from '../vim/text-buffer.ts';

export function promptSearch(
  prompt: PromptEditor,
  cursor: (text: Text, at: number) => void,
) {
  let query: { value: string; from: number; direction: 1 | -1 } | undefined;
  let previousSearch: { value: string; direction: 1 | -1 } | undefined;
  prompt.query = () =>
    query ? (query.direction === 1 ? '/' : '?') + query.value : undefined;

  function handleSearch(data: string, text: Text) {
    if (!query) {
      return false;
    }
    if (matchesKey(data, 'escape')) {
      cursor(text, query.from);
      query = undefined;
    } else if (matchesKey(data, 'enter')) {
      if (query.value) {
        previousSearch = { value: query.value, direction: query.direction };
      }
      query = undefined;
    } else {
      const typed = printableKeyText(data);
      if (matchesKey(data, 'backspace')) {
        query.value = dropLastGrapheme(query.value);
      } else if (typed) {
        query.value += typed;
      }
      cursor(
        text,
        search(text, query.value, query.from, query.direction) ?? query.from,
      );
    }
    if (!query) {
      prompt.mode = 'NORMAL';
    }
    prompt.redraw();
    return true;
  }

  return {
    handleSearch,
    reset() {
      query = undefined;
      previousSearch = undefined;
    },
    word(text: Text, at: number, action: '*' | '#') {
      const word = text.object(at, 'w', false, 1);
      const value = word ? text.value.slice(word.start, word.end) : '';
      if (value) {
        previousSearch = { value, direction: action === '*' ? 1 : -1 };
        cursor(text, search(text, value, at, previousSearch.direction) ?? at);
      }
    },
    start(at: number, action: '/' | '?') {
      query = { value: '', from: at, direction: action === '/' ? 1 : -1 };
      prompt.mode = 'SEARCH';
      prompt.redraw();
    },
    repeat(text: Text, at: number, action: 'n' | 'N', count: number) {
      if (!previousSearch) {
        return;
      }
      const reverse = previousSearch.direction === 1 ? -1 : 1;
      const direction = action === 'n' ? previousSearch.direction : reverse;
      cursor(
        text,
        search(text, previousSearch.value, at, direction, count) ?? at,
      );
    },
  };
}
