export interface Case {
  buffer: BufferName;
  state: string;
  keys: string;
}

const lines = (cursorLine: number, column: number) =>
  ['alpha beta', '  gamma delta', '', 'epsilon zeta', '    eta']
    .map((line, index) =>
      index === cursorLine
        ? `${line.slice(0, column)}|${line.slice(column)}`
        : line,
    )
    .join('\n');

const buffers = {
  words: [
    '|foo bar, baz.qux  quux_1 end',
    'foo b|ar, baz.qux  quux_1 end',
    'foo bar, baz|.qux  quux_1 end',
  ],
  lines: [lines(0, 7), lines(1, 5), lines(3, 3)],
  pairs: [
    `call(o|ne, "two [x] three", {k: 'v'}) <a b>`,
    `call(one, "two [|x] three", {k: 'v'}) <a b>`,
    `call(one, "two [x] three", {k: '|v'}) <a b>`,
    `call(one, "two [x] three", {k: 'v'}) <a |b>`,
  ],
  unicode: ['naïve c|afé 日本語 👍 ok'],
} as const;
type BufferName = keyof typeof buffers;

const all: Array<Case> = [];

const keys = (list: string) => list.trim().split(/\s+/u);

function add(names: ReadonlyArray<BufferName>, list: ReadonlyArray<string>) {
  for (const buffer of names) {
    for (const state of buffers[buffer]) {
      for (const sequence of list) {
        all.push({ buffer, state, keys: sequence });
      }
    }
  }
}

const text: ReadonlyArray<BufferName> = ['words', 'lines', 'unicode'];

add(
  text,
  keys(`
    h l j k 0 ^ $ w b e W B E gg G { } <Left> <Right> <Up> <Down>
    2h 2l 2w 3w 2b 2e 3e 2W 2B 2E 2$ 2<Down> 2G 2gg
    fa Fa ta Ta fe Fe 2fa 2Fa fa; fa, ta; ta, Fa; Ta;
    /a<CR> ?a<CR> /a<CR>n /a<CR>N /A<CR> * # *n
  `),
);
add(['pairs'], keys(`% $% 0f(% 0f[% f{ f" f' T(`));

const targets = keys(`
  h l j k 0 ^ $ w b e W B E gg G { } fa Fa ta Ta 2w 3e 2j
`);
const words = keys('iw aw iW aW 2iw');
const delimited = keys(`
  i( a( i) ib ab i[ a[ i{ a{ iB aB i<lt> a<lt> i" a" i' a' i\` a\` %
`);

const operators: ReadonlyArray<(target: string) => string> = [
  (target) => `d${target}`,
  (target) => `c${target}X<Esc>`,
  (target) => `y${target}P`,
];
for (const operator of operators) {
  add(text, targets.map(operator));
  add(['words', 'unicode'], words.map(operator));
  add(['pairs'], delimited.map(operator));
}

add(
  ['words', 'lines'],
  keys('gu gU > <lt> =').flatMap((operator) =>
    keys('w $ j iw G').map((target) => operator + target),
  ),
);

add(
  ['words', 'lines'],
  keys(`
    dd 2dd ccX<Esc> yyP yyp 2yyP >> <lt><lt> == 2>> guu gUU

    x 3x X 2X sX<Esc> SX<Esc> D CX<Esc> YP J 2J gJ ~ 3~ ra 2ra

    iX<Esc> aX<Esc> IX<Esc> AX<Esc> oX<Esc> OX<Esc>
    ione<Space>two<Esc> iab<BS>c<Esc> iX<Esc>0giY<Esc>

    yiwp yiw$p yiw2P ddp ddP dwP xp yy<Down>p
    "ayiww"ap "ayiww"Ayiw"aP "adw"bdw"aP"bP "ayy"aP

    dwu dwu<C-r> dwdwuu dwdw2u xxxu<C-r><C-r> iX<Esc>u
    dw. dw2. x3. cwX<Esc>W. AX<Esc>0. ral. ~. dawu. yiwP. >>. oX<Esc>.

    vd vld viwd vawd v$d vey veyP viwcX<Esc> vlohd viw<Esc>gvd vwx
    vjd vkd v0d vfad v2ld. Vd Vjd VyP VcX<Esc>
    <C-v>ld <C-v>jld <C-v>jlcX<Esc> <C-v>jlyP <C-v>j$d
  `),
);
add(['pairs'], keys('vi(d va"d vi[cX<Esc> vi{y$p v%d'));

export const cases: ReadonlyArray<Case> = all;
