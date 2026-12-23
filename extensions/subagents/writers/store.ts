import { errorMessage } from '@devastion/lib';
import type { WriterPatch } from './workspace.ts';

export type WriterState =
  | { readonly kind: 'queued' }
  | { readonly kind: 'running'; readonly tool?: string }
  | {
      readonly kind: 'ready';
      readonly patch: WriterPatch;
      /** Why the patch did not fit when the user applied it. */
      readonly conflict?: string;
    }
  /** Another writer is resolving the conflicts of this patch. */
  | {
      readonly kind: 'merging';
      readonly patch: WriterPatch;
      readonly conflict: string;
      readonly by: number;
    }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'stopped' }
  | {
      readonly kind: 'applied' | 'merged' | 'rejected';
      readonly paths: ReadonlyArray<string>;
    };

/** The clone of a writer, with what the store needs from it. */
interface WriterWorkspace {
  patch(signal: AbortSignal): Promise<WriterPatch>;
  dispose(): Promise<void>;
}

/** Runs the role once in its clone and returns its report. */
export type RunWriter = (
  task: string,
  signal: AbortSignal,
  onTool: (tool: string) => void,
) => Promise<string>;

/** A role that changes files in its own clone while the agent does other work. */
export interface Writer {
  readonly id: number;
  readonly role: string;
  readonly task: string;
  readonly state: WriterState;
  readonly report: string;
}

interface Entry extends Writer {
  state: WriterState;
  report: string;
  readonly workspace: WriterWorkspace;
  readonly run: RunWriter;
  /** The writer whose conflicts this one resolves. */
  readonly merges: number | undefined;
  controller: AbortController;
  work: Promise<void>;
  isDisposed: boolean;
}

interface StartOptions {
  readonly role: string;
  /** What the panel shows. */
  readonly task: string;
  /** What the role gets. Defaults to the task. */
  readonly prompt?: string;
  readonly merges?: number;
  readonly workspace: WriterWorkspace;
  readonly run: RunWriter;
}

const isWorking = ({ state }: Writer) =>
  state.kind === 'queued' || state.kind === 'running';

/** Whether the writer still works or waits for a decision of the user. */
export function isOpen(writer: Writer): boolean {
  return (
    isWorking(writer) ||
    writer.state.kind === 'ready' ||
    writer.state.kind === 'merging'
  );
}

/** Runs writers, keeps their patches and removes their clones. */
export class WriterStore {
  readonly #entries = new Map<number, Entry>();
  readonly #listeners = new Set<() => void>();
  readonly #limit: number;
  readonly #onEnd: (writer: Writer) => void;
  #isClosed = false;
  #lastId = 0;

  constructor(limit: number, onEnd: (writer: Writer) => void) {
    this.#limit = limit;
    this.#onEnd = onEnd;
  }

  list(): ReadonlyArray<Writer> {
    return [...this.#entries.values()];
  }

  get(id: number): Writer {
    return this.#entry(id);
  }

  /** Calls the listener after each change until the returned function runs. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start({ role, task, prompt = task, merges, ...rest }: StartOptions): Writer {
    if (this.#isClosed) {
      throw new Error('The session is closing.');
    }
    const entry: Entry = {
      id: ++this.#lastId,
      role,
      task,
      merges,
      state: { kind: 'queued' },
      report: '',
      controller: new AbortController(),
      work: Promise.resolve(),
      isDisposed: false,
      ...rest,
    };
    this.#entries.set(entry.id, entry);
    const source = merges === undefined ? undefined : this.#entry(merges);
    if (source?.state.kind === 'ready') {
      source.state = {
        kind: 'merging',
        patch: source.state.patch,
        conflict: source.state.conflict ?? '',
        by: entry.id,
      };
    }
    this.#begin(entry, prompt, undefined);
    return entry;
  }

  /** Continues in the same clone, so the earlier changes stay. */
  revise(id: number, prompt: string): void {
    const entry = this.#entry(id);
    if (entry.state.kind !== 'ready') {
      throw new Error(`Writer ${id} has no patch to change.`);
    }
    const previous = entry.state;
    entry.controller = new AbortController();
    entry.state = { kind: 'queued' };
    this.#begin(entry, prompt, previous);
  }

  markConflict(id: number, conflict: string): void {
    const entry = this.#entry(id);
    if (entry.state.kind === 'ready') {
      entry.state = { ...entry.state, conflict };
      this.#changed();
    }
  }

  /** Records the user's decision and removes the clone. */
  async decide(id: number, decision: 'applied' | 'rejected'): Promise<void> {
    const entry = this.#entry(id);
    if (entry.state.kind !== 'ready') {
      throw new Error(`Writer ${id} has no patch to decide on.`);
    }
    entry.state = { kind: decision, paths: entry.state.patch.paths };
    const source = this.#release(entry, decision === 'applied');
    this.#changed();
    await Promise.all([
      this.#dispose(entry),
      source?.state.kind === 'merged' ? this.#dispose(source) : undefined,
    ]);
  }

  async stop(id: number): Promise<void> {
    const entry = this.#entry(id);
    entry.controller.abort();
    await entry.work;
  }

  /** Stops all writers and removes all clones. */
  async close(): Promise<void> {
    this.#isClosed = true;
    this.#listeners.clear();
    const entries = [...this.#entries.values()];
    for (const { controller } of entries) {
      controller.abort();
    }
    await Promise.all(entries.map(({ work }) => work));
    await Promise.all(entries.map((entry) => this.#dispose(entry)));
  }

  #begin(
    entry: Entry,
    prompt: string,
    previous: Extract<WriterState, { kind: 'ready' }> | undefined,
  ) {
    entry.work = this.#run(entry, prompt, previous);
    this.#changed();
  }

  async #run(
    entry: Entry,
    prompt: string,
    previous: Extract<WriterState, { kind: 'ready' }> | undefined,
  ) {
    const { signal } = entry.controller;
    try {
      await this.#turn(entry, signal);
      entry.state = { kind: 'running' };
      this.#changed();
      entry.report = await entry.run(prompt, signal, (tool) => {
        if (entry.state.kind === 'running') {
          entry.state = { kind: 'running', tool };
          this.#changed();
        }
      });
      const patch = await entry.workspace.patch(signal);
      entry.state = patch.paths.length
        ? { kind: 'ready', patch }
        : { kind: 'unchanged' };
    } catch (error) {
      if (previous) {
        entry.state = previous;
        entry.report = signal.aborted
          ? 'The revision was stopped. This is the earlier patch.'
          : `The revision failed: ${errorMessage(error)}. This is the earlier patch.`;
      } else {
        entry.state = signal.aborted
          ? { kind: 'stopped' }
          : { kind: 'failed', reason: errorMessage(error) };
      }
    }
    if (entry.state.kind !== 'ready') {
      this.#release(entry, false);
      await this.#dispose(entry).catch(() => undefined);
    }
    if (!this.#isClosed) {
      this.#changed();
      this.#onEnd(entry);
    }
  }

  /** Waits until fewer writers than the limit are running. */
  async #turn(entry: Entry, signal: AbortSignal) {
    const isFirst = () => {
      const entries = [...this.#entries.values()];
      const running = entries.filter(({ state }) => state.kind === 'running');
      const next = entries.find(({ state }) => state.kind === 'queued');
      return running.length < this.#limit && next === entry;
    };
    const { promise, resolve } = Promise.withResolvers<void>();
    const check = () => {
      if (signal.aborted || isFirst()) {
        resolve();
      }
    };
    const release = this.onChange(check);
    signal.addEventListener('abort', check, { once: true });
    try {
      check();
      await promise;
      signal.throwIfAborted();
    } finally {
      release();
      signal.removeEventListener('abort', check);
    }
  }

  /** Ends the wait of the writer whose conflicts this one resolved. */
  #release({ merges, id }: Entry, isApplied: boolean): Entry | undefined {
    const source = merges === undefined ? undefined : this.#entries.get(merges);
    if (source?.state.kind !== 'merging' || source.state.by !== id) {
      return undefined;
    }
    const { patch, conflict } = source.state;
    source.state = isApplied
      ? { kind: 'merged', paths: patch.paths }
      : { kind: 'ready', patch, conflict };
    return source;
  }

  async #dispose(entry: Entry) {
    if (!entry.isDisposed) {
      entry.isDisposed = true;
      await entry.workspace.dispose();
    }
  }

  #entry(id: number): Entry {
    const entry = this.#entries.get(id);
    if (!entry) {
      throw new Error(`There is no writer ${id}.`);
    }
    return entry;
  }

  #changed() {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
