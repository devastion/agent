import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import {
  columns,
  dropLastGrapheme,
  frame,
  frameInnerWidth,
  glyphs,
  hud,
  overlay,
  overlaySizes,
  pad,
  printableKeyText,
  queueUserDialog,
  scrollOffset,
  spread,
  styles,
} from '@devastion/lib/ui';
import type { PromptEditor } from './prompt/pi-adapter.ts';
import { shortcuts } from './shortcuts.ts';
import type { Prefix, Shortcut } from './shortcuts.ts';
import { fuzzyFilter, visibleWidth } from '@earendil-works/pi-tui';
import type { Component } from '@earendil-works/pi-tui';
import type { OverlayHost } from '@devastion/lib/ui';

type ShortcutLabel = { key: string; label: string; group: string };
type PickerShortcut = ShortcutLabel & { mode: 'Prompt' | 'Reader' | 'Both' };

function shortcutPopup(
  theme: Theme,
  prefix: string,
  items: ReadonlyArray<ShortcutLabel>,
  width: number,
  rows: number,
) {
  const s = styles(theme);
  const groups = Map.groupBy(items, (item) => item.group);
  const inner = frameInnerWidth(width);
  const count = inner >= 62 ? 2 : 1;
  const size = Math.floor((inner - (count - 1) * 2) / count);
  const parts: Array<{ width: number; lines: Array<string> }> = Array.from(
    { length: count },
    () => ({ width: size, lines: [] }),
  );
  let shown = 0;
  const sections = [...groups];
  if (count === 2) {
    sections.sort((a, b) => b[1].length - a[1].length);
  }
  for (const [heading, entries] of sections) {
    const { lines } = parts.reduce((a, b) =>
      a.lines.length <= b.lines.length ? a : b,
    );
    const keys = entries.map((item) => item.key.slice(prefix.length).trim());
    const keyWidth = Math.max(...keys.map((key) => visibleWidth(key)));
    const remaining = rows - 3 - lines.length;
    const visible = entries
      .flatMap((item, index) => {
        const key = keys[index] ?? '';
        const label = s.accent(pad(key, keyWidth)) + '  ' + item.label;
        return visibleWidth(label) <= size ? [label] : [];
      })
      .slice(0, Math.max(0, remaining));
    if (visible.length) {
      lines.push(s.title(heading), ...visible);
      shown += visible.length;
    }
  }
  return frame(theme, width, columns(parts, '  '), {
    title: prefix + ' ' + glyphs().dot + ' Normal',
    footer:
      prefix === 'Space' && shown < items.length
        ? 'Esc  Cancel   ?  All shortcuts'
        : 'Esc  Cancel',
  });
}

function shortcutPopupComponent(
  theme: Theme,
  prefix: string,
  items: ReadonlyArray<ShortcutLabel>,
  rows: () => number,
): Component {
  return {
    render: (width) => shortcutPopup(theme, prefix, items, width, rows()),
    invalidate() {},
  };
}

function searchShortcuts<Item extends ShortcutLabel>(
  entries: ReadonlyArray<Item>,
  query: string,
) {
  const term = query.trim().replace(/^space /iu, 'Space ');
  if (!term) {
    return entries;
  }
  const exact = entries.filter((item) => item.key === term);
  if (exact.length) {
    return exact;
  }

  const literal = entries.filter(
    (item) =>
      item.key.startsWith(term) ||
      item.label.toLowerCase().includes(term.toLowerCase()),
  );
  if (literal.length) {
    return literal;
  }
  return fuzzyFilter([...entries], term, (item) => item.label);
}

function pickShortcut<Item extends PickerShortcut>(
  ctx: OverlayHost,
  entries: ReadonlyArray<Item>,
  signal: AbortSignal,

  unavailable: (item: Item) => string | undefined,
) {
  return overlay<Item | undefined>(
    ctx,
    {
      size: overlaySizes.picker,
      signal,
      fallback: undefined,
    },
    ({ theme, rows, redraw, keys }, done) => {
      const s = styles(theme);
      let query = '';
      let matches = searchShortcuts(entries, query);
      let selected = 0;
      let offset = 0;
      return {
        invalidate() {},
        handleInput(data) {
          const item = matches[selected];
          if (keys.matches(data, 'tui.select.cancel')) {
            done(undefined);
            return;
          }
          if (keys.matches(data, 'tui.select.confirm')) {
            if (item && !unavailable(item)) {
              done(item);
            }
            return;
          }
          const up = keys.matches(data, 'tui.select.up');
          if (up || keys.matches(data, 'tui.select.down')) {
            const delta = up ? -1 : 1;
            selected = Math.max(
              0,
              Math.min(matches.length - 1, selected + delta),
            );
          } else {
            query = keys.matches(data, 'tui.editor.deleteCharBackward')
              ? dropLastGrapheme(query)
              : (query + (printableKeyText(data) ?? '')).slice(0, 100);
            selected = 0;
            matches = searchShortcuts(entries, query);
          }
          redraw();
        },
        render(width) {
          const g = glyphs();
          const inner = frameInnerWidth(width);
          const limit = Math.max(1, rows() - 4);
          offset = scrollOffset(offset, selected, limit, matches.length);
          const body = matches.slice(offset, offset + limit).map((item, i) => {
            const active = selected === offset + i;
            const mode = item.mode === 'Both' ? 'Prompt, Reader' : item.mode;
            const text =
              (active ? g.marker + ' ' : '  ') +
              pad(item.key, 11) +
              ' ' +
              item.label;
            const line = spread(text, mode, inner);
            if (active) {
              return theme.bg('selectedBg', line);
            }
            return unavailable(item) ? s.meta(line) : line;
          });
          const item = matches[selected];
          const reason = item && unavailable(item);
          if (!item) {
            body.push(s.meta('No matching shortcuts'));
          }
          return frame(
            theme,
            width,
            [
              s.accent('/ ') + query + s.accent(g.caret),
              ...body,
              reason
                ? s.tone('warning', reason)
                : s.meta(item ? item.group : 'Backspace to edit'),
            ],
            {
              title: 'Shortcuts',
              badge: item ? selected + 1 + ' / ' + matches.length : '',
              footer:
                (reason || !item ? '' : 'Enter run   ') +
                'Esc back   ' +
                g.arrow.up +
                g.arrow.down +
                ' select',
              scroll: { first: 1, offset, rows: limit, total: matches.length },
            },
          ).slice(0, rows());
        },
      };
    },
  );
}

const entries = shortcuts.filter((item) => item.leader !== 'help');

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
          ({ theme, rows }) =>
            shortcutPopupComponent(theme, prefix, prefixed(prefix), rows),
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
