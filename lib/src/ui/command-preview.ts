import { matchesKey } from '@earendil-works/pi-tui';
import { displayGuard } from './display-guard.ts';
import { frame, frameRows, innerWidth } from './frame.ts';
import { fit, hardWrap } from './layout.ts';
import { overlay, overlaySizes } from './overlay.ts';
import type { OverlayHost } from './overlay.ts';
import { styles } from './style.ts';

/** Quiet time before approval works, so text typed for the prompt can't approve. */
const approvalDelay = 500;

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
      const guard = displayGuard<{ page: number; last: boolean }>(env);
      let ready = false;
      let timer: NodeJS.Timeout | undefined;
      function wait() {
        clearTimeout(timer);
        ready = false;
        timer = setTimeout(() => {
          ready = true;
          env.redraw();
        }, approvalDelay);
      }
      return {
        capturesViewportInput: true,
        dispose() {
          clearTimeout(timer);
        },
        invalidate() {
          guard.clear();
        },
        render(width) {
          const room = env.rows() - frameRows;
          if (width !== columns || room !== pageSize) {
            columns = width;
            pageSize = room;
            page = 0;
          }
          if (width < 30 || room < 1) {
            guard.clear();
            return width > 0 ? [fit('Resize to review', width)] : [];
          }
          const lines = preview
            .split('\n')
            .flatMap((line) => hardWrap(line, innerWidth(width)));
          const last = page === Math.ceil(lines.length / pageSize) - 1;
          guard.show({ page, last });
          if (!timer) {
            wait();
          }
          const key = last ? approve : (next ?? fallbackNext);
          const hint = `${key} ${last ? 'approve' : 'next'}`;
          const action = last && !ready ? styles(env.theme).chrome(hint) : hint;
          return frame(
            env.theme,
            width,
            lines.slice(page * pageSize, (page + 1) * pageSize),
            {
              title,
              footer: key
                ? `${action}   ${declineKey} decline`
                : `${declineKey} decline`,
            },
          );
        },
        handleInput(data) {
          if (declines(data)) {
            done(false);
            return;
          }
          if (ready && data === approve && guard.shows({ page, last: true })) {
            done(true);
            return;
          }
          if (
            guard.shows({ page, last: false }) &&
            (env.keys.matches(data, 'tui.select.confirm') ||
              data === fallbackNext)
          ) {
            page++;
          }
          wait();
          env.redraw();
        },
      };
    },
  );
}
