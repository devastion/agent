import { redactionMarkerPattern } from '@devastion/lib/permissions';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { Register } from '../vim/keys.ts';
import { putLimit } from '../vim/operations.ts';
import { allowsInsertion } from './shortcut-actions.ts';

export function register(text: string): Register {
  return { shape: 'char', parts: [text] };
}

export function draftText(
  ctx: ExtensionContext,
  mask: (text: string) => string,
  source: string,
  mode?: 'prepare' | 'restore',
) {
  const text = mask(source);
  if (mode === 'prepare' && redactionMarkerPattern.test(text)) {
    return undefined;
  }
  if (ctx.ui.getEditorText()) {
    ctx.ui.notify('Clear or stash the draft first.', 'warning');
    return undefined;
  }
  if (mode !== 'prepare' && !allowsInsertion(ctx, '', text)) {
    return undefined;
  }
  const expanded = text.replaceAll('\t', '    ');
  if (Buffer.byteLength(expanded) > putLimit) {
    ctx.ui.notify('Vim put would make the draft too large.', 'warning');
    return undefined;
  }
  if (mode === 'prepare' && expanded !== text) {
    ctx.ui.notify(
      'Pi expands tabs to spaces. Review the command before submitting.',
      'warning',
    );
  }
  return expanded;
}
