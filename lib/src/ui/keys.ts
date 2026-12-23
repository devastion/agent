import { decodePrintableKey, parseKey } from '@earendil-works/pi-tui';

const characters = new Intl.Segmenter();

export function printable(data: string) {
  return (
    decodePrintableKey(data) ??
    (/[^\p{Cc}]/u.test(data) && !/\p{Cc}/u.test(data) ? data : undefined)
  );
}

export function modalKey(data: string) {
  const key = printable(data) ?? parseKey(data) ?? '';
  if (key === 'left' || key === 'right' || key === 'up' || key === 'down') {
    return { left: 'h', right: 'l', up: 'k', down: 'j' }[key];
  }
  return key;
}

export function withoutLast(value: string) {
  return value.slice(0, [...characters.segment(value)].at(-1)?.index ?? 0);
}
