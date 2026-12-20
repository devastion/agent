import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { openInterview } from './interview.ts';

const dialogs = new WeakMap<ExtensionContext['ui'], Promise<void>>();

export function queueUserDialog<T>(
  context: ExtensionContext,
  open: () => Promise<T>,
): Promise<T> {
  const ui = context.ui;
  const result = (dialogs.get(ui) ?? Promise.resolve()).then(open);
  dialogs.set(
    ui,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

export function askUser(
  context: ExtensionContext,
  questions: Parameters<typeof openInterview>[1],
  signal: AbortSignal,
  review?: Parameters<typeof openInterview>[3],
) {
  return queueUserDialog(context, () =>
    openInterview(context, questions, signal, review),
  );
}
