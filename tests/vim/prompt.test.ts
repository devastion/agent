import { describe, expect, test } from 'vite-plus/test';

import { shortcuts } from '../../extensions/editor/shortcuts.ts';
import { vim } from '../harness/vim.ts';

const draft = 'foo |bar baz';

test.each(['dj', 'dk', 'cj', 'ck'])(
  '%s leaves a single line intact',
  async (keys) => {
    expect((await vim(draft, keys)).state).toBe(draft);
  },
);

test.each([
  ['|abcd', 'xrZ.', '|Zcd'],
  ['|abcd', 'xrZl.', 'Z|Zd'],
  ['|abcd', 'x~.', 'BC|d'],
  ['|abcd', 'x>>.', '|    bcd'],
  ['|abcd', 'xgUll.', 'B|Cd'],
  ['|ab\nc\nd', 'xJ.', 'b c| d'],
  ['|ab\nc\nd', 'xgJ.', 'bc|d'],
])(
  'repeat in %s after %s uses the latest edit',
  async (start, keys, expected) => {
    expect((await vim(start, keys)).state).toBe(expected);
  },
);

describe('keys only the prompt has', () => {
  test.for([
    ['gr', 'gr:1'],
    ['ga', 'ga:1'],
    ['gc', 'gc:1'],
    ['g/', 'g/:1'],
    [']m', ']m:1'],
    ['3[c', '[c:3'],
    ['2]e', ']e:2'],
  ])('%s opens the transcript reader', async ([keys = '', shortcut]) => {
    const run = await vim(draft, keys);
    expect(run.reader).toEqual([shortcut]);
    expect(run.state).toBe(draft);
  });

  test.for([
    ['<Space>m', 'app.model.select'],
    ['<Space>s', 'stash'],
    ['<Space>/', 'transcriptSearch'],
    ['zz', 'scroll:zz'],
    ['<C-d>', 'scroll:ctrl+d'],
    [']s', ']s'],
  ])('%s is handed to the extension', async ([keys = '', action]) => {
    const run = await vim(draft, keys);
    expect(run.actions).toEqual([action]);
    expect(run.state).toBe(draft);
  });

  test('<Space><Space> opens the command palette', async () => {
    expect((await vim(draft, '<Space><Space>')).actions).toEqual(['palette']);
  });

  test('the leader does nothing with a key it does not know', async () => {
    const run = await vim(draft, '<Space>!');
    expect(run).toMatchObject({ actions: [], reader: [], state: draft });
  });

  test.for([
    ['<Space>d', '|'],
    ['<Space>f@', 'foo @@|bar baz [INSERT]'],
    ['Rx<Esc>', 'foo |xar baz'],
  ])('%s edits the draft', async ([keys = '', state]) => {
    expect((await vim(draft, keys)).state).toBe(state);
  });
});

test.for([
  ['Rxy', 'xy|cd [REPLACE]'],
  ['Rxy<Esc>l', 'xy|cd'],
  ['Rxy<Esc>u', '|abcd'],
  ['Rxyz123<Esc>', 'xyz12|3'],
])(
  '%s replaces successive characters until Escape',
  async ([keys = '', state]) => {
    expect((await vim('|abcd', keys)).state).toBe(state);
  },
);

describe('prompt history', () => {
  const history = ['first', 'second'];

  test.for([
    ['k', '|second'],
    ['kk', '|first'],
    ['2k', '|first'],
    ['kkj', 'secon|d'],
    ['[p', '|second'],
  ])('%s browses it in NORMAL mode', async ([keys = '', state]) => {
    expect((await vim('|', keys, { history })).state).toBe(state);
  });

  test('browses backward and forward from the middle of multiline prompts', async () => {
    const options = { history: ['old\nentry', 'new\nentry'] };
    expect((await vim('draft\nse|cond', '[p', options)).state).toBe(
      '|new\nentry',
    );
    expect((await vim('draft\nse|cond', '2[p<Down>]p', options)).state).toBe(
      'new\nentr|y',
    );
  });
});

test.for([
  ['ab|c\ndef', '2rX', 'ab|c\ndef'],
  ['ab|c', '2rX', 'ab|c'],
  ['ab|c\ndef', 'rX', 'ab|X\ndef'],
  ['a|e\u0301🙂\ndef', '2rX', 'a|XX\ndef'],
])(
  'keeps counted replacement within the current line',
  async ([draft = '', keys = '', state]) => {
    expect((await vim(draft, keys)).state).toBe(state);
  },
);

describe('the system clipboard', () => {
  test('uses the unnamed register in memory', async () => {
    const run = await vim(draft, 'yiwP', { clipboard: 'kept' });
    expect(run.clipboard).toBe('kept');
    expect(run.state).toBe('foo ba|rbar baz');
  });

  test('uses the system clipboard only for the + register', async () => {
    expect((await vim(draft, '"+yiw')).clipboard).toBe('bar');
    expect((await vim(draft, '"+yy')).clipboard).toBe('foo bar baz\n');
    expect((await vim(draft, '"+P', { clipboard: 'X ' })).state).toBe(
      'foo X| bar baz',
    );
  });

  test('is left alone by a named register', async () => {
    const run = await vim(draft, '"adiw"aP', { clipboard: 'kept' });
    expect(run).toMatchObject({ clipboard: 'kept', state: 'foo ba|r baz' });
  });

  test('keeps the draft when it cannot be written', async () => {
    const run = await vim(draft, '"+dw', { clipboard: false });
    expect(run.state).toBe(draft);
  });

  test('is pasted as a code block by the leader', async () => {
    const run = await vim('|', '<Space>v', { clipboard: 'ls -la' });
    expect(run.state).toBe('```\nls -la\n``|`');
  });
});

test('refuses a put larger than 1 MiB, counting UTF-8 bytes', async () => {
  const operation = await vim('|', '"+P', { clipboard: 'é'.repeat(524_289) });
  expect(operation.state).toBe('|');
  expect(operation.warnings).toEqual([
    'Vim put would make the draft too large.',
  ]);
});

test('refuses a shell command from the clipboard in an empty draft', async () => {
  const operation = await vim('|', '"+P', { clipboard: '  ! echo hello' });
  expect(operation.state).toBe('|');
  expect(operation.warnings).toHaveLength(1);
});

test('refuses a put that makes a prose draft a shell command', async () => {
  const blocked = await vim('|prose', '"+P', { clipboard: '! echo ' });
  expect(blocked.state).toBe('|prose');
  expect(blocked.warnings).toHaveLength(1);
  const allowed = await vim('p|rose', '"+P', { clipboard: '! echo ' });
  expect(allowed.state).toBe('p! echo| rose');
  expect(allowed.warnings).toEqual([]);
});

test('the shortcut catalog keeps typed actions unique and routes leader aliases', async () => {
  expect(new Set(shortcuts.map((item) => item.key)).size).toBe(
    shortcuts.length,
  );
  const state = 'he|llo';
  for (const [keys, expected] of [
    ['ge', 'ge:1'],
    ['3]e', ']e:3'],
    ['gm', 'gm:1'],
    ['gM', 'gM:1'],
  ] as const) {
    const run = await vim(state, keys);
    expect(run.reader).toEqual([expected]);
    expect(run.state).toBe(state);
  }
  expect((await vim(state, '<Space>?')).actions).toEqual(['help']);
  expect((await vim(state, '<Space>p')).actions).toEqual(['putCode']);
});
