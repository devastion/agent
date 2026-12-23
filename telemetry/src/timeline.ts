import type { Outcome } from './recorder.ts';

type ActiveRun = {
  label: string;
  started: number;
};

type Row = {
  label: string;
  status: Outcome | 'running';
  durationMs: number;
};

/** Session-only metadata. No prompts, arguments, output or error text. */
export class RunTimeline {
  private readonly active = new Set<ActiveRun>();
  private readonly recent: Array<Row> = [];
  private dropped = 0;

  discard() {
    this.dropped++;
  }

  start(label: string, started = performance.now()) {
    const run = { label: label.slice(0, 128), started };
    const tracked = this.active.size < 128;
    if (tracked) {
      this.active.add(run);
    } else {
      this.dropped++;
    }
    return {
      tracked,
      get started() {
        return run.started;
      },
      restart() {
        run.started = performance.now();
      },
      finish: (status: Outcome, durationMs?: number) => {
        if (!this.active.delete(run)) {
          return;
        }
        const elapsed = durationMs ?? performance.now() - run.started;
        this.recent.unshift({
          label: run.label,
          status,
          durationMs: Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : 0,
        });
        if (this.recent.length > 200) {
          this.recent.pop();
          this.dropped++;
        }
      },
    };
  }

  snapshot() {
    const now = performance.now();
    const rows: Array<Row> = [...this.active].map(({ label, started }) => ({
      label,
      status: 'running',
      durationMs: now - started,
    }));
    return {
      rows: rows.concat(this.recent),
      running: this.active.size,
      dropped: this.dropped,
    };
  }
}
