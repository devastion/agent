import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  replaceControlCharacters,
  stripTerminalSequences,
} from '@earendil-works/pi-tui';

export function displayLabel(text: string): string {
  return replaceControlCharacters(stripTerminalSequences(text))
    .replaceAll(/[\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, ' ')
    .trim();
}

export function modelLabel(
  model: ExtensionContext['model'],
  includeProvider = false,
): string {
  if (
    !model ||
    (model.id === 'unknown' &&
      model.provider === 'unknown' &&
      model.api === 'unknown')
  ) {
    return 'no model';
  }
  const id = displayLabel(model.id);
  const provider = includeProvider ? displayLabel(model.provider) : '';
  return id ? (provider ? `${provider}/${id}` : id) : 'no model';
}

export function sanitizeTerminalText(text: string): string {
  return stripTerminalSequences(text)
    .replaceAll(/\r\n?/gu, '\n')
    .replaceAll(/[^\P{Cc}\n\t]|\p{Bidi_Control}/gu, '');
}
