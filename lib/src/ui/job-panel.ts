import { openListPanel } from './list-panel.ts';
import type { OverlayHost } from './overlay.ts';
import type { Tone } from './style.ts';

/** One background job, as the panel shows it. */
export interface JobRow {
  readonly id: number;
  readonly command: string;
  readonly state: 'running' | 'exited' | 'failed' | 'stopped';
  readonly detail: string;
}

/** Where the panel reads jobs from and what it can do with them. */
export interface JobSource {
  rows(): ReadonlyArray<JobRow>;
  output(id: number): string;
  stop(id: number): void;
  /** Calls the listener after each change until the returned function runs. */
  onChange(listener: () => void): () => void;
}

const tones = {
  running: 'accent',
  exited: 'success',
  failed: 'error',
  stopped: 'muted',
} as const satisfies Record<JobRow['state'], Tone>;

/** Shows the jobs, with the latest output of the selected one below them. */
export async function openJobPanel(
  host: OverlayHost,
  source: JobSource,
): Promise<void> {
  await openListPanel(host, {
    title: 'Jobs',
    empty: 'No background jobs',
    textTitle: 'Output',
    noText: 'No output yet',
    startsAt: 'end',
    rows: () =>
      source.rows().map((job) => ({
        ...job,
        label: job.command,
        tone: tones[job.state],
      })),
    text: ({ id }) => source.output(id),
    actions: ({ state }) =>
      state === 'running'
        ? [
            {
              key: 'x',
              hint: 'stop',
              run: (id) => {
                source.stop(id);
                return undefined;
              },
            },
          ]
        : [],
    onChange: (listener) => source.onChange(listener),
  });
}
