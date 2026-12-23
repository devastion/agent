import {
  isRecord,
  subagentActivityFinished,
  subagentActivityStarted,
} from '@devastion/lib';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import { activityFrame, displayLabel, hud } from '@devastion/lib/ui';
import type { ActivityRow } from '@devastion/lib/ui';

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

export default function activity(pi: ExtensionAPI): void {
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
            return activityFrame(theme, width, shown(Date.now()), Date.now());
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
