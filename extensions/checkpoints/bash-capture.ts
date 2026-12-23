import type { FileSnapshot } from '@devastion/lib/files';
import type {
  BashOperations,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { changedFiles } from './git-status.ts';
import type { headCommit, headVersion } from './head-version.ts';

// Capturing many files per command is slow and pushes older automatic
// checkpoints out of retention.
const maxChangedFiles = 50;
const gitTimeoutMs = 10_000;

interface BashCaptureDeps {
  capture(
    ctx: ExtensionContext,
    path: string,
    signal: AbortSignal,
  ): Promise<FileSnapshot>;
  save(ctx: ExtensionContext, file: FileSnapshot): Promise<void>;
  shell(ctx: ExtensionContext): BashOperations | undefined;
  headCommit: typeof headCommit;
  headVersion: typeof headVersion;
  warn(ctx: ExtensionContext, text: string): void;
}

type Pending =
  | { skipped: true }
  | {
      skipped: false;
      commit: string | undefined;
      snapshots: Map<string, FileSnapshot>;
      unknown: Set<string>;
    };

// Bash changes no single known file, so Git status before and after the
// command finds what it changed. Files that were already modified are
// captured beforehand; files that were clean come from the commit that was
// checked out beforehand.
export function bashCapture(deps: BashCaptureDeps) {
  const pending = new Map<string, Pending>();
  // Parallel commands see each other's changes; save each version once.
  const saved = new Set<string>();
  const warned = new Set<string>();

  function warnOnce(ctx: ExtensionContext, text: string) {
    if (!warned.has(text)) {
      warned.add(text);
      deps.warn(ctx, text);
    }
  }

  // The run's own signal is already aborted after an interrupted command,
  // which is when capture matters most.
  async function changedPaths(ctx: ExtensionContext, signal: AbortSignal) {
    const changes = await changedFiles(ctx, signal, deps.shell(ctx)).catch(
      () => undefined,
    );
    return changes && [...new Set(changes.map(({ path }) => path))];
  }

  return {
    async before(id: string, ctx: ExtensionContext) {
      try {
        const signal = AbortSignal.timeout(gitTimeoutMs);
        const paths = await changedPaths(ctx, signal);
        if (!paths) {
          return;
        }
        if (paths.length > maxChangedFiles) {
          pending.set(id, { skipped: true });
          warnOnce(
            ctx,
            `Bash changes are not captured while more than ${maxChangedFiles} files have uncommitted changes.`,
          );
          return;
        }
        const commit = await deps
          .headCommit(ctx.cwd, signal)
          .catch(() => undefined);
        const snapshots = new Map<string, FileSnapshot>();
        const unknown = new Set<string>();
        for (const path of paths) {
          try {
            snapshots.set(path, await deps.capture(ctx, path, signal));
          } catch {
            unknown.add(path);
          }
        }
        pending.set(id, { skipped: false, commit, snapshots, unknown });
      } catch {
        // Capture is best effort and must never block the command.
      }
    },

    async after(id: string, ctx: ExtensionContext) {
      const entry = pending.get(id);
      pending.delete(id);
      if (!entry || entry.skipped) {
        return;
      }
      try {
        const signal = AbortSignal.timeout(gitTimeoutMs);
        const paths = await changedPaths(ctx, signal);
        if (!paths) {
          return;
        }
        let added = paths.filter((path) => !entry.snapshots.has(path));
        if (added.length > maxChangedFiles) {
          added = [];
          warnOnce(
            ctx,
            `A Bash command changed more than ${maxChangedFiles} files. Their earlier versions are not captured.`,
          );
        }
        for (const path of [...entry.snapshots.keys(), ...added]) {
          if (entry.unknown.has(path)) {
            continue;
          }
          const before =
            entry.snapshots.get(path) ??
            (entry.commit
              ? await deps
                  .headVersion(ctx.cwd, path, signal, entry.commit)
                  .catch(() => undefined)
              : undefined);
          const current = await deps
            .capture(ctx, path, signal)
            .catch(() => undefined);
          const key = `${path}\0${before?.digest}`;
          if (
            before &&
            current &&
            before.digest !== current.digest &&
            !saved.has(key)
          ) {
            saved.add(key);
            await deps.save(ctx, before).catch(() => undefined);
          }
        }
      } catch {
        // Capture is best effort and must never fail the command.
      }
    },

    clear() {
      pending.clear();
      saved.clear();
    },
  };
}
