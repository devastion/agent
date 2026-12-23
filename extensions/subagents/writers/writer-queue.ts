import { errorMessage } from '@devastion/lib/diagnostics';
import type { WriterPatch } from './clone-and-patch.ts';

export type WriterState =
  | { readonly kind: 'queued' }
  | { readonly kind: 'running'; readonly tool?: string }
  | {
      readonly kind: 'ready';
      readonly patch: WriterPatch;

      readonly conflict?: string;
    }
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

interface WriterWorkspace {
  patch(signal: AbortSignal): Promise<WriterPatch>;
  restore(patch: WriterPatch, signal: AbortSignal): Promise<void>;
  dispose(): Promise<void>;
}

export type RunWriter = (
  task: string,
  signal: AbortSignal,
  onTool: (tool: string) => void,
) => Promise<string>;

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

  readonly merges: number | undefined;
  controller: AbortController;
  work: Promise<void>;
  isDisposed: boolean;
  needsRestore: boolean;
}

interface StartOptions {
  readonly role: string;

  readonly task: string;

  readonly prompt?: string;
  readonly merges?: number;
  readonly workspace: WriterWorkspace;
  readonly run: RunWriter;
}

const isWorking = ({ state }: Writer) =>
  state.kind === 'queued' || state.kind === 'running';

export function isOpen(writer: Writer): boolean {
  // The integrator occupies the original writer's slot while merging.
  return isWorking(writer) || writer.state.kind === 'ready';
}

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

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start({ role, task, prompt = task, merges, ...rest }: StartOptions): Writer {
    if (this.#isClosed) {
      throw new Error('The session is closing.');
    }
    const source = merges === undefined ? undefined : this.#entry(merges);
    if (source && source.state.kind !== 'ready') {
      throw new Error(`Writer ${source.id} has no patch to merge.`);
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
      needsRestore: false,
      ...rest,
    };
    this.#entries.set(entry.id, entry);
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

  async decide(id: number, decision: 'applied' | 'rejected'): Promise<void> {
    const entry = this.#entry(id);
    if (entry.state.kind !== 'ready') {
      throw new Error(`Writer ${id} has no patch to decide on.`);
    }
    entry.state = { kind: decision, paths: entry.state.patch.paths };
    const closed = [entry];
    let source = this.#release(entry, decision === 'applied');
    while (source?.state.kind === 'merged') {
      closed.push(source);
      source = this.#release(source, true);
    }
    this.#changed();
    await Promise.all(closed.map((writer) => this.#dispose(writer)));
  }

  async stop(id: number): Promise<void> {
    const entry = this.#entry(id);
    entry.controller.abort();
    await entry.work;
  }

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
      if (previous && entry.needsRestore) {
        await entry.workspace.restore(previous.patch, signal);
        entry.needsRestore = false;
      }
      entry.report = await entry.run(prompt, signal, (tool) => {
        if (entry.state.kind === 'running') {
          entry.state = { kind: 'running', tool };
          this.#changed();
        }
      });
      const patch = await entry.workspace.patch(signal);
      signal.throwIfAborted();
      entry.state = patch.paths.length
        ? { kind: 'ready', patch }
        : { kind: 'unchanged' };
    } catch (error) {
      if (previous) {
        entry.needsRestore = true;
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
