export type Prefix = 'g' | 'Space';

const jumps = {
  ge: 'Latest error',
  gt: 'Last tool call',
  gm: 'Last response',
  gM: 'Last user message',
  gr: 'Open transcript',
  'g/': 'Search transcript',
  ga: 'Cell actions',
  gy: 'Copy last response',
  gc: 'Copy last code block',
  gp: 'Insert last code block',
  '[e': 'Previous error',
  ']e': 'Next error',
  '[t': 'Previous tool call',
  ']t': 'Next tool call',
  '[m': 'Previous message',
  ']m': 'Next message',
  '[c': 'Previous code block',
  ']c': 'Next code block',
};

export type ReaderShortcut = keyof typeof jumps;

export function isJump(key: string): key is ReaderShortcut {
  return Object.hasOwn(jumps, key);
}

type Group =
  | 'Transcript'
  | 'Draft'
  | 'Session'
  | 'Tools'
  | 'Navigation'
  | 'Reader';

export type Shortcut = {
  key: string;
  label: string;
  group: Group;
  mode: 'Prompt' | 'Reader' | 'Both';
  leader?: string;
};

function leader(
  key: string,
  label: string,
  group: Group,
  action: string,
): Shortcut {
  return { key: 'Space ' + key, label, group, leader: action, mode: 'Prompt' };
}

export const shortcuts: Array<Shortcut> = [
  ...Object.entries(jumps).map(([key, label]): Shortcut => ({
    key,
    label,
    group: ['gy', 'gc', 'gp'].includes(key) ? 'Draft' : 'Transcript',
    mode: key.startsWith('g') && key !== 'ga' ? 'Prompt' : 'Both',
  })),
  { key: 'gg', label: 'First line', group: 'Navigation', mode: 'Both' },
  { key: 'gi', label: 'Resume insertion', group: 'Draft', mode: 'Prompt' },
  {
    key: 'gv',
    label: 'Reselect last selection',
    group: 'Draft',
    mode: 'Prompt',
  },
  { key: 'gJ', label: 'Join without space', group: 'Draft', mode: 'Prompt' },
  { key: 'g;', label: 'Previous edit', group: 'Navigation', mode: 'Prompt' },
  { key: 'g,', label: 'Next edit', group: 'Navigation', mode: 'Prompt' },
  { key: 'gu', label: 'Lowercase + motion', group: 'Draft', mode: 'Prompt' },
  { key: 'gU', label: 'Uppercase + motion', group: 'Draft', mode: 'Prompt' },
  leader('Space', 'Command palette', 'Tools', 'palette'),
  leader('?', 'Find a shortcut', 'Tools', 'help'),
  leader('/', 'Search transcript', 'Tools', 'transcriptSearch'),
  leader('m', 'Select model', 'Tools', 'app.model.select'),
  leader('t', 'Cycle thinking level', 'Tools', 'app.thinking.cycle'),
  leader('u', 'Context usage', 'Tools', 'usage'),
  leader('n', 'New session', 'Session', 'app.session.new'),
  leader('r', 'Resume session', 'Session', 'app.session.resume'),
  leader('b', 'Session tree', 'Session', 'app.session.tree'),
  leader('c', 'Compact context', 'Session', 'compact'),
  leader('q', 'Queue follow-up', 'Session', 'queue'),
  leader('s', 'Stash draft', 'Draft', 'stash'),
  leader('S', 'Restore stash', 'Draft', 'stashBrowse'),
  leader('h', 'Prompt history', 'Draft', 'history'),
  leader('e', 'External editor', 'Draft', 'app.editor.external'),
  leader('f', 'Attach file', 'Draft', 'file'),
  leader('a', 'Paste image', 'Draft', 'app.clipboard.pasteImage'),
  leader('p', 'Insert last code block', 'Draft', 'putCode'),
  leader('v', 'Paste clipboard as code', 'Draft', 'clipboard'),
  leader('y', 'Copy draft', 'Draft', 'yank'),
  leader('d', 'Clear draft', 'Draft', 'clear'),
  {
    key: 'gA',
    label: 'Browse transcript cells',
    group: 'Reader',
    mode: 'Reader',
  },
  { key: 'za', label: 'Toggle fold', group: 'Reader', mode: 'Reader' },
  { key: 'q', label: 'Close transcript', group: 'Reader', mode: 'Reader' },
  { key: '/', label: 'Search forward', group: 'Navigation', mode: 'Both' },
  { key: '?', label: 'Search backward', group: 'Navigation', mode: 'Both' },
];

export const leaders = new Map<string, string>();
for (const item of shortcuts) {
  if (item.leader) {
    leaders.set(item.key.slice('Space '.length), item.leader);
  }
}
