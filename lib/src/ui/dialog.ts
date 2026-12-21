import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { matchesKey } from '@earendil-works/pi-tui';
import { openInterview } from './interview.ts';

const dialogs = new WeakMap<ExtensionContext['ui'], Promise<void>>();

type TerminalInput = Pick<ExtensionContext['ui'], 'onTerminalInput'>;

export function cancelOnEscape(ui: TerminalInput, controller: AbortController) {
  return ui.onTerminalInput((data) => {
    if (!matchesKey(data, 'escape')) {
      return undefined;
    }
    controller.abort();
    return { consume: true };
  });
}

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
