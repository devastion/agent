export type GlyphSet = 'nerd' | 'unicode' | 'ascii';

export const glyphSetNames: ReadonlyArray<GlyphSet> = [
  'nerd',
  'unicode',
  'ascii',
];

export interface Glyphs {
  readonly set: GlyphSet;
  readonly corner: {
    readonly topLeft: string;
    readonly topRight: string;
    readonly bottomLeft: string;
    readonly bottomRight: string;
    readonly teeLeft: string;
    readonly teeRight: string;
  };
  readonly rule: string;
  readonly side: string;
  readonly thumb: string;
  readonly dot: string;

  readonly range: string;
  readonly marker: string;
  readonly ellipsis: string;
  readonly fold: string;
  readonly caret: string;
  readonly block: string;
  readonly check: string;
  readonly cross: string;
  readonly alert: string;
  readonly busy: string;
  readonly busyFrames: ReadonlyArray<string>;
  readonly cancelled: string;
  readonly skipped: string;
  readonly incomplete: string;
  readonly box: { readonly on: string; readonly off: string };
  readonly meter: {
    readonly full: string;
    readonly half: string;
    readonly empty: string;
  };
  readonly arrow: {
    readonly up: string;
    readonly down: string;
    readonly left: string;
    readonly right: string;
  };
  readonly icon: {
    readonly folder: string;
    readonly model: string;
    readonly thinking: string;
    readonly context: string;
    readonly turns: string;
    readonly clock: string;
    readonly branch: string;
    readonly session: string;
    readonly note: string;
    readonly search: string;
    readonly input: string;
    readonly output: string;
  };
}

const unicode: Glyphs = {
  set: 'unicode',
  corner: {
    topLeft: '╭',
    topRight: '╮',
    bottomLeft: '╰',
    bottomRight: '╯',
    teeLeft: '├',
    teeRight: '┤',
  },
  rule: '─',
  side: '│',
  thumb: '┃',
  dot: '·',
  range: '–',
  marker: '❯',
  ellipsis: '…',
  fold: '▸',
  caret: '▏',
  block: '█',
  check: '✓',
  cross: '✗',
  alert: '⚠',
  busy: '⠹',
  busyFrames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  cancelled: '⊘',
  skipped: '–',
  incomplete: '◐',
  box: { on: '[✓]', off: '[ ]' },
  meter: { full: '⣶', half: '⣤', empty: '⣀' },
  arrow: { up: '↑', down: '↓', left: '←', right: '→' },
  icon: {
    folder: '',
    model: '',
    thinking: '',
    context: 'ctx ',
    turns: 'turns ',
    clock: '',
    branch: '⎇ ',
    session: '→ ',
    note: '',
    search: '⌕ ',
    input: '↑ ',
    output: '↓ ',
  },
};

const nerd: Glyphs = {
  ...unicode,
  set: 'nerd',
  icon: {
    ...unicode.icon,
    folder: '\u{F024B} ',
    model: '\u{F06A9} ',
    thinking: '\u{F051B} ',
    context: '\u{F035B} ',
    turns: '\u{F0B7B} ',
    clock: '\u{F0954} ',
    branch: '\u{F418} ',
    session: '\u{F0054} ',
    note: '\u{F02FD} ',
  },
};

const ascii: Glyphs = {
  set: 'ascii',
  corner: {
    topLeft: '+',
    topRight: '+',
    bottomLeft: '+',
    bottomRight: '+',
    teeLeft: '+',
    teeRight: '+',
  },
  rule: '-',
  side: '|',
  thumb: '#',
  dot: '|',
  range: '-',
  marker: '>',
  ellipsis: '...',
  fold: '>',
  caret: '_',
  block: '#',
  check: '+',
  cross: 'x',
  alert: '!',
  busy: '*',
  busyFrames: ['|', '/', '-', '\\'],
  cancelled: '/',
  skipped: '-',
  incomplete: '~',
  box: { on: '[x]', off: '[ ]' },
  meter: { full: '#', half: '=', empty: '-' },
  arrow: { up: 'up', down: 'down', left: 'left', right: 'right' },
  icon: {
    folder: '',
    model: '',
    thinking: '',
    context: 'ctx ',
    turns: 'turns ',
    clock: '',
    branch: 'on ',
    session: '> ',
    note: '',
    search: '',
    input: 'in ',
    output: 'out ',
  },
};

const sets: Readonly<Record<GlyphSet, Glyphs>> = { nerd, unicode, ascii };

function glyphSet(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GlyphSet {
  const requested = env['PI_GLYPHS']?.trim().toLowerCase();
  if (
    requested === 'nerd' ||
    requested === 'unicode' ||
    requested === 'ascii'
  ) {
    return requested;
  }
  const locale = env['LC_ALL'] || env['LC_CTYPE'] || env['LANG'] || '';
  if (env['TERM'] === 'linux' || (locale && !/utf-?8/iu.test(locale))) {
    return 'ascii';
  }
  return 'nerd';
}

let override: GlyphSet | undefined;

export function withGlyphs<T>(set: GlyphSet, fn: () => T): T {
  const previous = override;
  override = set;
  try {
    return fn();
  } finally {
    override = previous;
  }
}

export function glyphs(
  env?: Readonly<Record<string, string | undefined>>,
): Glyphs {
  if (env === undefined && override !== undefined) {
    return sets[override];
  }
  return sets[glyphSet(env ?? process.env)];
}

export const usageLevels = { warning: 75, error: 90 } as const;

export const breakpoints = { icons: 56, framed: 32 } as const;
