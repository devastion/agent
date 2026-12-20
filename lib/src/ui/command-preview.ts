import { matchesKey } from '@earendil-works/pi-tui';
import { frame, frameRows, innerWidth } from './frame.ts';
import { fit, hardWrap } from './layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost } from './overlay.ts';

export function confirmCommandPreview(
  host: OverlayHost,
  title: string,
  preview: string,
  signal?: AbortSignal,
) {
  return overlay(
    host,
    {
      fallback: false,
      size: overlaySizes.viewer,
      signal,
      blocked: { kind: 'permission', message: title },
    },
    (env, done) => {
      const cancel = env.keys.getKeys('tui.select.cancel');
      const confirm = env.keys.getKeys('tui.select.confirm');
      const declineKeys = cancel.length ? cancel : (['escape'] as const);
      const declineKey = declineKeys[0];
      const declines = (data: string) =>
        declineKeys.some((key) => matchesKey(data, key));
      const next = confirm.find(
        (key) => !declineKeys.some((decline) => decline === key),
      );
      const available = 'yanbcdefghijklmopqrstuvwxz'
        .split('')
        .filter(
          (key) =>
            !declines(key) && !env.keys.matches(key, 'tui.select.confirm'),
        );
      const fallbackNext = next ? undefined : available.pop();
      const approve = available[0];
      let columns = 0;
      let pageSize = 0;
      let page = 0;
      let displayed:
        | { page: number; last: boolean; columns: number }
        | undefined;
      return {
        capturesViewportInput: true,
        invalidate() {
          displayed = undefined;
        },
        render(width) {
          const room = env.rows() - frameRows;
          if (width !== columns || room !== pageSize) {
            columns = width;
            pageSize = room;
            page = 0;
          }
          if (width < 30 || room < 1) {
            displayed = undefined;
            return width > 0 ? [fit('Resize to review', width)] : [];
          }
          const lines = preview
            .split('\n')
            .flatMap((line) => hardWrap(line, innerWidth(width)));
          const last = page === Math.ceil(lines.length / pageSize) - 1;
          displayed = { page, last, columns: env.terminal().columns };
          const action = last ? 'approve' : 'next';
          const key = last ? approve : (next ?? fallbackNext);
          return frame(
            env.theme,
            width,
            lines.slice(page * pageSize, (page + 1) * pageSize),
            {
              title,
              footer: key
                ? `${key} ${action}   ${declineKey} decline`
                : `${declineKey} decline`,
            },
          );
        },
        handleInput(data) {
          if (declines(data)) {
            done(false);
          } else if (
            displayed?.page === page &&
            displayed.columns === env.terminal().columns &&
            pageSize === env.rows() - frameRows
          ) {
            if (displayed.last && data === approve) {
              done(true);
            } else if (
              !displayed.last &&
              (env.keys.matches(data, 'tui.select.confirm') ||
                data === fallbackNext)
            ) {
              page++;
              env.redraw();
            }
          }
        },
      };
    },
  );
}
