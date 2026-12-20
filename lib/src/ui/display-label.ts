import {
  replaceControlCharacters,
  stripTerminalSequences,
} from '@earendil-works/pi-tui';

export function displayLabel(text: string): string {
  return replaceControlCharacters(stripTerminalSequences(text))
    .replaceAll(/[\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, ' ')
    .trim();
}

export function cleanText(text: string): string {
  return stripTerminalSequences(text)
    .replaceAll(/\r\n?/gu, '\n')
    .replaceAll(/[^\P{Cc}\n\t]|\p{Bidi_Control}/gu, '');
}
