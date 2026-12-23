import { sessionTimeline } from '@devastion/telemetry';
import type { Outcome } from '@devastion/telemetry';
import {
  displayLabel,
  fit,
  frame,
  frameRows,
  frameInnerWidth,
  overlay,
  overlaySizes,
  spread,
  styles,
} from '@devastion/lib/ui';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

function duration(ms: number) {
  const elapsed = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (elapsed < 1000) {
    return `${Math.round(elapsed)}ms`;
  }
  const seconds = Math.floor(elapsed / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

function outcome(
  theme: Parameters<typeof styles>[0],
  value: Outcome | 'running',
) {
  const s = styles(theme);
  const tone =
    value === 'success'
      ? 'success'
      : value === 'error' || value === 'truncated'
        ? 'error'
        : value === 'deferred'
          ? 'warning'
          : value === 'cancelled'
            ? 'muted'
            : 'accent';
  return s.tone(tone, value);
}

export default function runs(pi: ExtensionAPI): void {
  pi.registerCommand('runs', {
    description: 'Inspect the current session’s recent execution timeline',
    async handler(_args, context) {
      if (!context.hasUI) {
        process.stderr.write('/runs requires TUI or RPC.\n');
        return;
      }
      const timeline = sessionTimeline(context);
      if (!timeline) {
        context.ui.notify('No local run timeline is available.', 'info');
        return;
      }
      const snapshot = timeline.snapshot();
      const recent = snapshot.rows.length - snapshot.running;
      if (context.mode !== 'tui') {
        const summary = `${snapshot.running} running · ${recent} recent · ${snapshot.dropped} discarded`;
        const rows = snapshot.rows
          .slice(0, 8)
          .map(
            (run) =>
              `${fit(displayLabel(run.label), 48)} · ${run.status} · ${duration(run.durationMs)}`,
          );
        const more = snapshot.rows.length > rows.length ? 'More in TUI.' : '';
        context.ui.notify(
          [summary, ...rows, ...(more ? [more] : [])].join('\n'),
          'info',
        );
        return;
      }

      let offset = 0;
      await overlay<void>(
        context,
        { size: overlaySizes.viewer, fallback: undefined },
        ({ theme, keys, rows: available, redraw }, done) => {
          const timer = setInterval(redraw, 1000);
          return {
            capturesViewportInput: true,
            render(width) {
              const current = timeline.snapshot();
              const page = Math.max(1, available() - frameRows);
              offset = Math.min(
                offset,
                Math.max(0, current.rows.length - page),
              );
              const visible = current.rows.slice(offset, offset + page);
              const rowWidth = frameInnerWidth(width);
              const body = visible.map((run) => {
                const right = `${outcome(theme, run.status)} ${duration(run.durationMs)}`;
                const label = fit(displayLabel(run.label), rowWidth - 24);
                return spread(label, right, rowWidth);
              });
              if (!body.length) {
                body.push('No operations observed yet.');
              }
              return frame(theme, width, body, {
                title: 'Runs',
                badge: `${current.running} running · ${current.rows.length - current.running} recent · ${current.dropped} discarded`,
                footer: '↑↓ scroll  Esc close',
                ...(current.rows.length > page
                  ? {
                      scroll: {
                        first: 1,
                        rows: page,
                        offset,
                        total: current.rows.length,
                      },
                    }
                  : null),
              });
            },
            invalidate() {},
            handleInput(data) {
              if (keys.matches(data, 'tui.select.cancel')) {
                done();
              } else if (keys.matches(data, 'tui.select.up')) {
                offset = Math.max(0, offset - 1);
                redraw();
              } else if (keys.matches(data, 'tui.select.down')) {
                const count = timeline.snapshot().rows.length;
                const page = Math.max(1, available() - frameRows);
                offset = Math.min(offset + 1, Math.max(0, count - page));
                redraw();
              }
            },
            dispose() {
              clearInterval(timer);
            },
          };
        },
      );
    },
  });
}
