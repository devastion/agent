import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';

import { fit, spread } from './layout.ts';
import { frame, innerWidth } from './frame.ts';
import { styles } from './style.ts';
import type { Tone } from './style.ts';
import { glyphs } from './tokens.ts';

export type ActivityStatus =
  | 'running'
  | 'success'
  | 'error'
  | 'cancelled'
  | 'truncated'
  | 'deferred';

export interface ActivityRow {
  name: string;
  started: number;
  finished?: number;
  status: ActivityStatus;
}

const limit = 4;

function marker(theme: Theme, status: ActivityStatus) {
  const s = styles(theme);
  const [text, tone]: [string, Tone] =
    status === 'running'
      ? [glyphs().marker, 'accent']
      : status === 'success'
        ? [glyphs().check, 'success']
        : status === 'cancelled'
          ? ['-', 'muted']
          : [glyphs().alert, status === 'deferred' ? 'warning' : 'error'];
  return s.tone(tone, text);
}

export function activityFrame(
  theme: Theme,
  width: number,
  tasks: ReadonlyArray<ActivityRow>,
  now: number,
): Array<string> {
  const rank = ({ status }: ActivityRow) =>
    status === 'running'
      ? 0
      : status === 'error' || status === 'truncated'
        ? 1
        : 2;
  const sorted = tasks.toSorted(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0
        ? a.started - b.started
        : (b.finished ?? 0) - (a.finished ?? 0)),
  );
  const s = styles(theme);
  const rowWidth = innerWidth(width);
  const rows = sorted.slice(0, limit).map((task) => {
    const lead = `${marker(theme, task.status)} `;
    const elapsed = s.meta(
      `${Math.max(0, ((task.finished ?? now) - task.started) / 1000).toFixed(0)}s`,
    );
    const name = fit(
      task.name,
      rowWidth - visibleWidth(lead) - visibleWidth(elapsed) - 1,
    );
    return spread(lead + name, elapsed, rowWidth);
  });
  if (sorted.length > limit) {
    rows.push(fit(s.meta(`+${sorted.length - limit} more`), width));
  }
  const running = tasks.filter(({ status }) => status === 'running').length;
  return frame(theme, width, rows, {
    title: 'Activity',
    badge: running ? `${running} running` : '',
    footer: s.meta('/runs for details'),
  });
}
