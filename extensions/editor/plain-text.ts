import { sanitizeTerminalText } from '@devastion/lib/ui';

export function plainText(value: string) {
  return sanitizeTerminalText(value).replaceAll('\t', '    ');
}
