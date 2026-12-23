import { openListPanel } from './list-panel.ts';
import type { OverlayHost } from './overlay.ts';
import type { Tone } from './style.ts';

/** One background writer, as the panel shows it. */
export interface PatchRow {
  readonly id: number;
  /** The role and its task. */
  readonly label: string;
  readonly state:
    | 'working'
    | 'ready'
    | 'conflict'
    | 'merging'
    | 'applied'
    | 'closed'
    | 'failed';
  readonly detail: string;
}

/** What the user wants to do with a patch. */
export interface PatchChoice {
  readonly id: number;
  readonly action: 'apply' | 'reject' | 'revise' | 'merge';
}

/** Where the panel reads patches from. */
export interface PatchSource {
  rows(): ReadonlyArray<PatchRow>;
  /** The report and the diff. */
  text(id: number): string;
  stop(id: number): void;
  /** Calls the listener after each change until the returned function runs. */
  onChange(listener: () => void): () => void;
}

const tones = {
  working: 'accent',
  ready: 'warning',
  conflict: 'error',
  merging: 'accent',
  applied: 'success',
  closed: 'muted',
  failed: 'error',
} as const satisfies Record<PatchRow['state'], Tone>;

/** Colors the diff, which follows the report. */
function diffTones(
  lines: ReadonlyArray<string>,
): ReadonlyArray<Tone | undefined> {
  const start = lines.findIndex((line) => line.startsWith('diff --git '));
  return lines.map((line, index) => {
    if (start === -1 || index < start) {
      return undefined;
    }
    if (/^(?:diff --git |index |--- |\+\+\+ |@@ )/u.test(line)) {
      return 'muted';
    }
    return line.startsWith('+')
      ? 'success'
      : line.startsWith('-')
        ? 'error'
        : undefined;
  });
}

/** Shows the writers and their patches, and returns what the user chose. */
export function openPatchPanel(
  host: OverlayHost,
  source: PatchSource,
  selected?: number,
): Promise<PatchChoice | undefined> {
  const choice = (
    key: string,
    hint: string,
    action: PatchChoice['action'],
  ) => ({ key, hint, run: (id: number) => ({ id, action }) });
  return openListPanel<PatchRow & { tone: Tone }, PatchChoice>(host, {
    title: 'Patches',
    empty: 'No background writers',
    textTitle: 'Report and changes',
    noText: 'Nothing to show yet',
    startsAt: 'start',
    selected,
    rows: () =>
      source.rows().map((row) => ({ ...row, tone: tones[row.state] })),
    text: ({ id }) => source.text(id),
    lineTones: diffTones,
    actions({ state }) {
      switch (state) {
        case 'working':
          return [
            {
              key: 'x',
              hint: 'stop',
              run: (id) => {
                source.stop(id);
                return undefined;
              },
            },
          ];
        case 'ready':
        case 'conflict':
          return [
            choice('a', 'apply', 'apply'),
            ...(state === 'conflict' ? [choice('m', 'merge', 'merge')] : []),
            choice('s', 'send back', 'revise'),
            choice('r', 'reject', 'reject'),
          ];
        case 'merging':
        case 'applied':
        case 'closed':
        case 'failed':
          return [];
      }
    },
    onChange: (listener) => source.onChange(listener),
  });
}
