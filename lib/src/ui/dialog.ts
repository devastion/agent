import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { getKeybindings } from '@earendil-works/pi-tui';
import { openInterview } from './interview.ts';

const dialogs = new WeakMap<ExtensionContext['ui'], Promise<void>>();

type TerminalInput = Pick<ExtensionContext['ui'], 'onTerminalInput'>;

export function cancelOnInterrupt(
  ui: TerminalInput,
  controller: AbortController,
) {
  return ui.onTerminalInput((data) => {
    if (!getKeybindings().matches(data, 'app.interrupt')) {
      return undefined;
    }
    controller.abort();
    return { consume: true };
  });
}

export function queueUserDialog<T>(
  context: ExtensionContext,
  open: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const ui = context.ui;
  const previous = dialogs.get(ui) ?? Promise.resolve();
  const result = previous.then(() =>
    signal?.aborted
      ? Promise.reject(
          signal.reason ?? new DOMException('Aborted', 'AbortError'),
        )
      : open(),
  );
  const barrier = result.then(
    () => undefined,
    () => undefined,
  );
  dialogs.set(ui, barrier);
  if (!signal) {
    return result;
  }
  if (signal.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException('Aborted', 'AbortError'),
    );
  }
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () =>
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([result, cancelled]).finally(() => {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  });
}

export function askUser(
  context: ExtensionContext,
  questions: Parameters<typeof openInterview>[1],
  signal: AbortSignal,
  review?: Parameters<typeof openInterview>[3],
) {
  return queueUserDialog(
    context,
    () => openInterview(context, questions, signal, review),
    signal,
  ).catch((error: unknown) => {
    if (signal.aborted) {
      return { status: 'cancelled' } as const;
    }
    throw error;
  });
}
