export interface Divergence {
  keys: RegExp;

  state?: RegExp;

  cursor?: true;
  reason: string;
}

export const divergences: ReadonlyArray<Divergence> = [
  {
    keys: /^\d*[jk]$/u,
    reason:
      'Bare `j` and `k` browse the prompt history. The arrow keys move between lines.',
  },
  {
    keys: /^g(?:uu|UU)$/u,
    reason: '`guu` and `gUU` are not implemented.',
  },
  {
    keys: /[ia]<lt>/u,
    reason: '`i<` and `a<` are not implemented.',
  },
  {
    keys: /^SX/u,
    reason:
      '`S` changes to the end of the line, as `c$` does. In Vim it changes the whole line.',
  },

  {
    keys: /<Esc>/u,
    cursor: true,
    reason:
      'Leaving Insert mode keeps the cursor where it is. Vim moves it one character left.',
  },
  {
    keys: /^g[uU]/u,
    cursor: true,
    reason:
      '`gu` and `gU` leave the cursor in place when the text already has that case, and in column 0 after a linewise range. Vim goes to where the range starts.',
  },
  {
    keys: /^\d*(?:~|r.)$/u,
    cursor: true,
    reason:
      '`~` and a counted `r` leave the cursor on the first changed character. Vim ends after `~` and on the last replaced character.',
  },
  {
    keys: /^y\d*[weWE]P$/u,
    cursor: true,
    reason:
      'Putting characterwise text that spans lines leaves the cursor on its last character. Vim puts it on the first.',
  },
  {
    keys: /^(?:"a)?(?:\d*(?:dd|yy|>>|==|<lt><lt>)|V|[>=]|<lt>|[dy](?:gg|G|\d*[jk]))/u,
    cursor: true,
    reason:
      'A linewise change leaves the cursor in column 0, or where it was when nothing changed. Vim goes to the first non-blank.',
  },

  {
    keys: /^[dcy]?[{}]/u,
    reason:
      '`{` and `}` go to the line after a blank line and are linewise under an operator. Vim stops on the blank line and is characterwise. Without a blank line they do not move.',
  },
  {
    keys: /^(?:(?:[dcy>=]|g[uU]|<lt>)\d*[jk]|2(?:dd|yy|>>|\$))/u,
    reason:
      'A count or a `j`/`k` that runs past the first or last line is clamped to it. Vim does nothing.',
  },
  {
    keys: /^[cdy]?\d[wbWB]/u,
    state: /\n/u,
    reason:
      'Word motions skip an empty line. In Vim an empty line counts as a word.',
  },
  {
    keys: /^(?:"a)?(?:[dy>]|<lt>)[wW]/u,
    state: /\n/u,
    reason:
      '`dw`, `yw` and `>w` on the last word of a line run on into the next line. Vim stops at the end of the line.',
  },
  {
    keys: /^=w$/u,
    state: /b\|eta\n/u,
    reason: '`=w` on the last word of a line reindents the next line too.',
  },
  {
    keys: /^c2wX/u,
    state: /baz\|\./u,
    reason:
      '`c2w` from the last character of a word changes one word too many.',
  },
  {
    keys: /^c[bB]X/u,
    reason:
      'An operator whose motion cannot move still runs: `cb` at the start of the buffer enters Insert mode.',
  },
  {
    keys: /^[*#]/u,
    reason:
      '`*` and `#` search for the word under the cursor only. On punctuation Vim takes the next word on the line.',
  },
  {
    keys: /^[ft]a,$/u,
    reason:
      '`;` and `,` repeat only a find that succeeded. Vim remembers a failed one too.',
  },

  {
    keys: /2iw/u,
    reason:
      'A counted `iw` counts words. Vim also counts the white space between them.',
  },
  {
    keys: /a["'`]/u,
    reason:
      '`a"`, `a\'` and `` a` `` take the quotes and what is between them. Vim adds the white space after, or before.',
  },
  {
    keys: /[ia][()[\]{}bB]/u,
    state: /\(o\||\[\|x\]/u,
    reason:
      'A bracket object is found only around the cursor. Neovim also takes the next one on the line.',
  },

  {
    keys: /^[oO]X|^(?:cc|Vc|cG)X/u,
    reason:
      'A line opened by `o`, `O` or a linewise change starts in column 0. Neovim keeps the indent.',
  },
  {
    keys: /^>G$/u,
    reason: '`>` indents empty lines too. Vim leaves them empty.',
  },
  {
    keys: /^=/u,
    reason:
      '`=` gives each line the indent of the line above it, blank or not. Neovim uses the last non-blank line and leaves blank lines empty.',
  },
  {
    keys: /^\d*g?J$/u,
    reason:
      '`J` onto an empty line leaves a trailing space, and `gJ` drops the indent of the joined line. Vim adds no space, and `gJ` keeps the indent.',
  },
  {
    keys: /^v\$d$/u,
    reason:
      '`v$` ends on the last character. In Vim it includes the line break.',
  },
  {
    keys: /^<C-v>j\$d$/u,
    reason:
      '`<C-v>` with `$` selects a rectangle up to the cursor column. Vim extends every line to its end.',
  },

  {
    keys: /(?:~|ral|>>)\.$/u,
    reason: '`.` does not repeat `r`, `~`, `>`, `<`, `=`, `gu` or `gU`.',
  },
  {
    keys: /^x3\.$/u,
    reason:
      'A count on `.` runs the change that many times. Vim runs it once with the new count, so `x3.` stops at the end of the line.',
  },
  {
    keys: /^v2ld\.$/u,
    reason:
      'Repeating a visual change with `.` counts the line break as one of its characters.',
  },
];
