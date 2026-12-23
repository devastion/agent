import { openListPanel } from './list-panel.ts';
import type { OverlayHost } from './overlay.ts';
import type { Tone } from './style.ts';

export interface JobRow {
  readonly id: number;
  readonly command: string;
  readonly state: 'running' | 'exited' | 'failed' | 'stopped';
  readonly detail: string;
}

export interface JobSource {
  rows(): ReadonlyArray<JobRow>;
  output(id: number): string;
  stop(id: number): void;

  onChange(listener: () => void): () => void;
}

const tones = {
  running: 'accent',
  exited: 'success',
  failed: 'error',
  stopped: 'muted',
} as const satisfies Record<JobRow['state'], Tone>;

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
