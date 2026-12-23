import { cleanText } from '@devastion/lib/ui';

export function plainText(value: string) {
  return cleanText(value).replaceAll('\t', '    ');
}
