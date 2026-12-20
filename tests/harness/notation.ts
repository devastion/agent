const mark = '|';

export function parseState(state: string) {
  const offset = state.indexOf(mark);
  if (offset === -1 || state.includes(mark, offset + 1)) {
    throw new Error(`Expected one ${mark} in ${JSON.stringify(state)}`);
  }
  return { text: state.slice(0, offset) + state.slice(offset + 1), offset };
}

export function formatState(text: string, offset: number) {
  return text.slice(0, offset) + mark + text.slice(offset);
}

const named: Readonly<Record<string, string>> = {
  esc: '\u001b',
  cr: '\r',
  bs: '\u007f',
  space: ' ',
  tab: '\t',
  lt: '<',
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
};

export function terminalKeys(keys: string): Array<string> {
  return [...keys.matchAll(/<([^<>]+)>|./gsu)].map(([key, name]) => {
    if (name === undefined) {
      return key;
    }
    const lower = name.toLowerCase();
    const letter = /^c-([a-z])$/u.exec(lower)?.[1]?.codePointAt(0);
    if (letter !== undefined) {
      return String.fromCodePoint(letter & 31);
    }
    const value = named[lower];
    if (value === undefined) {
      throw new Error(`Unknown key <${name}> in ${JSON.stringify(keys)}`);
    }
    return value;
  });
}
