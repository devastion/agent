import { isRecord } from '@devastion/lib/diagnostics';
import {
  subagentActivityFinished,
  subagentActivityStarted,
} from './activity-events.ts';
import type { SubagentActivityOutcome } from './activity-events.ts';
import type { ExtensionAPI, Theme } from '@earendil-works/pi-coding-agent';
import {
  displayLabel,
  fit,
  frame,
  frameInnerWidth,
  glyphs,
  hud,
  spread,
  styles,
} from '@devastion/lib/ui';
import { visibleWidth } from '@earendil-works/pi-tui';
import type { Tone } from '@devastion/lib/ui';

type ActivityStatus = 'running' | SubagentActivityOutcome;

interface ActivityRow {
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

function activityFrame(
  theme: Theme,
  width: number,
  tasks: ReadonlyArray<ActivityRow>,
  now: number,
  timelineEnabled: boolean,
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
  const rowWidth = frameInnerWidth(width);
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
    ...(timelineEnabled ? { footer: s.meta('/runs for details') } : null),
  });
}

const lingerMs = 1800;
const minimumColumns = 84;
const maxTasks = 128;

function outcomeStatus(value: unknown): ActivityRow['status'] | undefined {
  switch (value) {
    case 'success':
    case 'error':
    case 'cancelled':
    case 'truncated':
    case 'deferred':
      return value;
    default:
      return undefined;
  }
}

export default function activity(
  pi: ExtensionAPI,
  timelineEnabled: boolean,
): void {
  const tasks = new Map<string, ActivityRow>();
  let close: (() => void) | undefined;
  let refresh: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = false;

  function shown(now: number) {
    return [...tasks.values()].filter(
      (task) => task.finished === undefined || now < task.finished + lingerMs,
    );
  }

  function update() {
    if (!active) {
      return;
    }
    const now = Date.now();
    for (const [id, task] of tasks) {
      if (task.finished !== undefined && now >= task.finished + lingerMs) {
        tasks.delete(id);
      }
    }
    clearInterval(timer);
    timer = tasks.size > 0 ? setInterval(update, 1000) : undefined;
    timer?.unref();
    refresh?.();
  }

  pi.events.on(subagentActivityStarted, (value) => {
    if (!active || !isRecord(value)) {
      return;
    }
    const { id, name } = value;
    if (typeof id !== 'string' || typeof name !== 'string') {
      return;
    }
    if (tasks.size >= maxTasks) {
      const finished = [...tasks].find(
        ([, task]) => task.finished !== undefined,
      );
      if (finished) {
        tasks.delete(finished[0]);
      } else {
        return;
      }
    }
    tasks.set(id, {
      name: displayLabel(name),
      started: Date.now(),
      status: 'running',
    });
    update();
  });
  pi.events.on(subagentActivityFinished, (value) => {
    if (!active || !isRecord(value)) {
      return;
    }
    const { id, outcome } = value;
    const status = outcomeStatus(outcome);
    if (typeof id !== 'string' || !status) {
      return;
    }
    const task = tasks.get(id);
    if (!task || task.status !== 'running') {
      return;
    }
    task.finished = Date.now();
    task.status = status;
    update();
  });

  pi.on('session_start', (_event, context) => {
    close?.();
    close = undefined;
    clearInterval(timer);
    timer = undefined;
    tasks.clear();
    active = context.mode === 'tui' && context.hasUI;
    if (!active) {
      return;
    }
    close = hud(
      context,
      {
        width: 42,
        height: 50,
        anchor: 'top-right',
        visible: (columns) =>
          columns >= minimumColumns && shown(Date.now()).length > 0,
      },
      ({ theme, redraw }) => {
        refresh = redraw;
        return {
          render(width) {
            return activityFrame(
              theme,
              width,
              shown(Date.now()),
              Date.now(),
              timelineEnabled,
            );
          },
          invalidate() {},
          dispose() {
            refresh = undefined;
          },
        };
      },
    );
  });
  pi.on('session_shutdown', () => {
    active = false;
    clearInterval(timer);
    timer = undefined;
    close?.();
    close = undefined;
    refresh = undefined;
    tasks.clear();
  });
}
