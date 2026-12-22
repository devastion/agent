import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import {
  hud,
  pickShortcut,
  queueUserDialog,
  shortcutPopup,
} from '@devastion/lib/ui';
import type { PromptEditor } from './adapter.ts';
import { shortcuts } from './shortcuts.ts';
import type { Prefix, Shortcut } from './shortcuts.ts';

const entries = shortcuts.filter((item) => item.leader !== 'help');

/** Lists the prompt shortcuts that start with a prefix. */
export function prefixed(prefix: Prefix) {
  return shortcuts.filter(
    (item) => item.mode !== 'Reader' && item.key.startsWith(prefix),
  );
}

export function connectShortcuts(
  ctx: ExtensionContext,
  prompt: PromptEditor,
  isCurrent: () => boolean,
  run: (item: Shortcut) => void,
  unavailableEdit: (key: string) => string | undefined,
) {
  const active = () =>
    ctx.mode === 'tui' && ctx.hasUI && isCurrent() && prompt.mode === 'NORMAL';
  prompt.showPrefix = (prefix) =>
    active()
      ? hud(
          ctx,
          {
            width: '90%',
            height: 75,
            anchor: 'bottom-center',
            visible: (width, height) =>
              width >= 24 && height >= 8 && prompt.host.focused !== false,
          },
          ({ theme, rows }) => ({
            render: (width) =>
              shortcutPopup(theme, prefix, prefixed(prefix), width, rows()),
            invalidate() {},
          }),
        )
      : undefined;

  function unavailable(item: Shortcut) {
    if (item.mode === 'Reader') {
      return 'Reader only. Open the transcript with gr.';
    }
    if (
      (item.leader === 'history' || item.leader === 'stashBrowse') &&
      prompt.host.getText()
    ) {
      return 'Clear or stash the draft first.';
    }
    if (item.leader === 'queue' && ctx.isIdle()) {
      return 'Available while Pi is responding.';
    }
    const action = item.leader;
    if (
      action?.startsWith('app.') &&
      !(action === 'app.clipboard.pasteImage' && prompt.host.onPasteImage) &&
      !prompt.host.actionHandlers.keys().some((binding) => binding === action)
    ) {
      return 'Action unavailable in this editor.';
    }
    return unavailableEdit(item.key);
  }

  return async () => {
    if (!active()) {
      return;
    }
    prompt.cancelPicker();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    prompt.cancelPicker = cancel;
    const ready = () => active() && !controller.signal.aborted;
    let choice: Shortcut | undefined;
    try {
      choice = await queueUserDialog(ctx, async () =>
        ready()
          ? pickShortcut(ctx, entries, controller.signal, unavailable)
          : undefined,
      );
    } finally {
      if (prompt.cancelPicker === cancel) {
        prompt.cancelPicker = () => undefined;
      }
    }
    if (!choice || !ready()) {
      return;
    }
    const reason = unavailable(choice);
    if (reason) {
      ctx.ui.notify(reason, 'warning');
    } else {
      run(choice);
    }
  };
}
