import { StringDecoder } from 'node:string_decoder';
import { setTimeout as delay } from 'node:timers/promises';
import { errorMessage } from '@devastion/lib';
import { cleanText } from '@devastion/lib/ui';
import type { BashOperations } from '@earendil-works/pi-coding-agent';

const maxRunning = 8;
const maxFinished = 20;
const outputLimit = 256 * 1024;
const lineLimit = 8 * 1024;

type JobState =
  | { readonly kind: 'running' }
  | { readonly kind: 'exited'; readonly code: number | null }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'stopped' };

/** A command that runs while the agent does other work. */
export interface Job {
  readonly id: number;
  readonly command: string;
  readonly wakeOn: string | undefined;
  readonly startedAt: number;
  readonly endedAt: number | undefined;
  readonly state: JobState;
  readonly hasMatched: boolean;
  /** The latest output, without terminal sequences. */
  output(): string;
}

/** Why a job wakes the agent. */
export type WakeReason = 'ended' | 'matched';

interface Entry extends Job {
  startedAt: number;
  endedAt: number | undefined;
  state: JobState;
  hasMatched: boolean;
  waiters: number;
  stop(): void;
  readonly ended: Promise<void>;
  readonly matched: Promise<void>;
}

interface StartOptions {
  readonly command: string;
  /** What the shell runs: the command and the user's shell prefix. */
  readonly script: string;
  readonly cwd: string;
  readonly wakeOn?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Returns the shell. It calls `onStart` when the command begins to run. */
  readonly shell: (onStart: () => void) => BashOperations;
}

/** Runs background commands, keeps their latest output and stops them together. */
export class JobStore {
  readonly #entries = new Map<number, Entry>();
  readonly #listeners = new Set<() => void>();
  readonly #wake: (job: Job, reason: WakeReason) => void;
  #nextId = 1;
  #closed = false;

  constructor(wake: (job: Job, reason: WakeReason) => void) {
    this.#wake = wake;
  }

  list(): ReadonlyArray<Job> {
    return [...this.#entries.values()];
  }

  get(id: number): Job {
    return this.#entry(id);
  }

  /** Calls the listener after each change until the returned function runs. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Resolves when the command runs, and rejects when it can't start. */
  async start({
    command,
    script,
    cwd,
    wakeOn,
    signal,
    shell,
  }: StartOptions): Promise<Job> {
    signal?.throwIfAborted();
    if (this.#closed || this.#running().length >= maxRunning) {
      throw new Error(
        `At most ${maxRunning} jobs can run at once. Stop one first.`,
      );
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const started = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    const matched = Promise.withResolvers<void>();
    const decoder = new StringDecoder('utf8');
    let text = '';
    let line = '';
    const entry: Entry = {
      id: this.#nextId++,
      command,
      wakeOn,
      startedAt: Date.now(),
      endedAt: undefined,
      state: { kind: 'running' },
      hasMatched: false,
      waiters: 0,
      stop: cancel,
      ended: ended.promise,
      matched: matched.promise,
      output: () =>
        cleanText(
          // A cut line could hide part of a secret from masking.
          text.length > outputLimit
            ? text.slice(text.indexOf('\n', text.length - outputLimit) + 1)
            : text,
        ),
    };
    const append = (chunk: string) => {
      text += chunk;
      if (text.length > outputLimit * 2) {
        text = text.slice(-outputLimit - lineLimit);
      }
      if (wakeOn !== undefined && !entry.hasMatched) {
        const recent = line + chunk;
        if (cleanText(recent).includes(wakeOn)) {
          entry.hasMatched = true;
          this.#report(entry, 'matched');
          matched.resolve();
        }
        line = recent.slice(recent.lastIndexOf('\n') + 1).slice(-lineLimit);
      }
      this.#changed();
    };
    const finish = (state: JobState) => {
      append(decoder.end());
      entry.state = state;
      entry.endedAt = Date.now();
      if (state.kind !== 'stopped') {
        this.#report(entry, 'ended');
      }
      ended.resolve();
      this.#prune();
      this.#changed();
    };

    // List it now, so that closing also stops a command that waits for approval.
    this.#entries.set(entry.id, entry);
    signal?.addEventListener('abort', cancel, { once: true });
    let isStarted = false;
    const run = shell(() => {
      isStarted = true;
      started.resolve();
    }).exec(script, cwd, {
      signal: controller.signal,
      onData: (chunk) => append(decoder.write(chunk)),
    });
    run.then(
      ({ exitCode }) => {
        started.resolve();
        finish({ kind: 'exited', code: exitCode });
      },
      (error: unknown) => {
        started.reject(error);
        if (isStarted) {
          finish(
            controller.signal.aborted
              ? { kind: 'stopped' }
              : { kind: 'failed', reason: errorMessage(error) },
          );
        }
      },
    );
    try {
      await started.promise;
      entry.startedAt = Date.now();
    } catch (error) {
      this.#entries.delete(entry.id);
      ended.resolve();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    this.#changed();
    return entry;
  }

  /** Waits for the job to end or to print its text. The caller reports the result. */
  async wait(id: number, ms: number, signal?: AbortSignal): Promise<Job> {
    const entry = this.#entry(id);
    if (entry.state.kind !== 'running') {
      return entry;
    }
    const timer = new AbortController();
    entry.waiters++;
    try {
      await Promise.race([
        entry.ended,
        ...(entry.hasMatched ? [] : [entry.matched]),
        delay(ms, undefined, {
          signal: signal
            ? AbortSignal.any([signal, timer.signal])
            : timer.signal,
        }),
      ]);
      return entry;
    } finally {
      entry.waiters--;
      timer.abort();
    }
  }

  async stop(id: number): Promise<Job> {
    const entry = this.#entry(id);
    if (entry.state.kind === 'running') {
      entry.stop();
      await entry.ended;
    }
    return entry;
  }

  /** Stops every job and reports nothing more. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#listeners.clear();
    await Promise.all(this.#running().map(({ id }) => this.stop(id)));
  }

  #running(): ReadonlyArray<Job> {
    return this.list().filter(({ state }) => state.kind === 'running');
  }

  #entry(id: number): Entry {
    const entry = this.#entries.get(id);
    if (!entry) {
      throw new Error(
        `There is no job ${id}. Use the read action without an ID to list jobs.`,
      );
    }
    return entry;
  }

  #report(entry: Entry, reason: WakeReason) {
    if (!this.#closed && entry.waiters === 0) {
      this.#wake(entry, reason);
    }
  }

  #changed() {
    for (const listener of this.#listeners) {
      listener();
    }
  }

  #prune() {
    const finished = this.list().filter(
      ({ state }) => state.kind !== 'running',
    );
    for (const { id } of finished.slice(0, -maxFinished)) {
      this.#entries.delete(id);
    }
  }
}
