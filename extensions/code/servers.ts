import { existsSync, watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { access, constants, readFile } from 'node:fs/promises';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasErrorCode, isRecord } from '@devastion/lib';
import type { ServerProcess } from '@devastion/lib';
import { FileChangeType } from 'vscode-languageserver-protocol/node';
import { beforeAbort, LanguageClient } from './client.ts';

export type Language = 'typescript' | 'nix';

interface Command {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
}

interface LanguageSupport {
  /** File extensions with the language IDs of the protocol. */
  readonly files: Readonly<Record<string, string>>;
  /** Characters that can be part of a name. */
  readonly nameCharacters: string;
  readonly command: (root: string) => Promise<Command>;
}

const startLimitMs = 20_000;
/** Stops an unused server, because it can hold a lot of memory. */
const idleLimitMs = 10 * 60_000;
/** Past this, a new server is faster than telling the old one. */
const changeLimit = 500;
const ignored = /(?:^|\/)(?:\.git|node_modules)(?:\/|$)/u;
const dependencies =
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/u;

async function typescriptCommand(root: string): Promise<Command> {
  const directory = join(root, 'node_modules/typescript');
  let version = '';
  try {
    const manifest: unknown = JSON.parse(
      await readFile(join(directory, 'package.json'), 'utf8'),
    );
    if (isRecord(manifest) && typeof manifest['version'] === 'string') {
      version = manifest['version'];
    }
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) {
      throw error;
    }
  }
  if (Number.parseInt(version, 10) < 7 || !version) {
    throw new Error(
      `Code intelligence needs TypeScript 7 or later in node_modules. ${version ? `This project has ${version}.` : 'This project has none.'}`,
    );
  }
  return {
    program: process.execPath,
    args: [join(directory, 'bin/tsc'), '--lsp', '--stdio'],
  };
}

async function nixCommand(): Promise<Command> {
  for (const directory of (process.env['PATH'] ?? '').split(delimiter)) {
    const program = join(directory, 'nixd');
    if (
      isAbsolute(directory) &&
      (await access(program, constants.X_OK).then(
        () => true,
        () => false,
      ))
    ) {
      return { program, args: [] };
    }
  }
  throw new Error('Code intelligence for Nix needs nixd on PATH.');
}

export const languages: Readonly<Record<Language, LanguageSupport>> = {
  typescript: {
    files: {
      '.ts': 'typescript',
      '.mts': 'typescript',
      '.cts': 'typescript',
      '.tsx': 'typescriptreact',
      '.js': 'javascript',
      '.mjs': 'javascript',
      '.cjs': 'javascript',
      '.jsx': 'javascriptreact',
    },
    nameCharacters: String.raw`\p{ID_Continue}$`,
    command: typescriptCommand,
  },
  nix: {
    files: { '.nix': 'nix' },
    nameCharacters: String.raw`\w'\-`,
    command: nixCommand,
  },
};

/** Finds the language of a file by its extension. */
export function languageOf(path: string): Language | undefined {
  const extension = extname(path);
  if (Object.hasOwn(languages.typescript.files, extension)) {
    return 'typescript';
  }
  return Object.hasOwn(languages.nix.files, extension) ? 'nix' : undefined;
}

interface RunningServer {
  readonly client: Promise<LanguageClient>;
  readonly changes: Map<string, FileChangeType>;
  readonly idle: NodeJS.Timeout;
  queue: Promise<unknown>;
}

/** Starts language servers when they are needed and tells them about changes. */
export class LanguageServers {
  readonly root: string;
  readonly #start: (
    program: string,
    args: ReadonlyArray<string>,
    cwd: string,
  ) => ServerProcess;
  readonly #running = new Map<Language, RunningServer>();
  readonly #failed = new Set<Language>();
  #watcher: FSWatcher | undefined;

  constructor(
    root: string,
    start: (
      program: string,
      args: ReadonlyArray<string>,
      cwd: string,
    ) => ServerProcess,
  ) {
    this.root = root;
    this.#start = start;
  }

  /** The languages with a server that is running or starting. */
  running(): ReadonlyArray<Language> {
    return [...this.#running.keys()];
  }

  /** Whether the last start of this server failed. */
  hasFailed(language: Language): boolean {
    return this.#failed.has(language);
  }

  /** Runs work on a server, after the work that is already waiting for it. */
  use<T>(
    language: Language,
    signal: AbortSignal,
    work: (client: LanguageClient) => Promise<T>,
  ): Promise<T> {
    const server = this.#running.get(language) ?? this.#launch(language);
    server.idle.refresh();
    const result = server.queue.then(async () => {
      const client = await server.client;
      signal.throwIfAborted();
      const changes = [...server.changes].map(([path, type]) => ({
        uri: pathToFileURL(path).href,
        type,
      }));
      server.changes.clear();
      await client.filesChanged(changes);
      return work(client);
    });
    server.queue = result.catch(() => undefined);
    return beforeAbort(result, signal);
  }

  /** Says that a file changed. The watcher reports the same a moment later. */
  noteChange(path: string, type: FileChangeType): void {
    for (const [language, { changes }] of this.#running) {
      changes.set(path, type);
      if (changes.size > changeLimit) {
        this.#stop(language);
      }
    }
  }

  close(): void {
    this.#watcher?.close();
    this.#watcher = undefined;
    for (const language of this.running()) {
      this.#stop(language);
    }
  }

  #launch(language: Language): RunningServer {
    this.#watch();
    const client = languages[language]
      .command(this.root)
      .then(({ program, args }) => {
        if (this.#running.get(language) !== server) {
          throw new Error('The language server was stopped.');
        }
        const process = this.#start(program, args, this.root);
        void process.ended.then(() => this.#forget(language, server));
        return LanguageClient.start(
          process,
          this.root,
          AbortSignal.timeout(startLimitMs),
        );
      });
    const server: RunningServer = {
      client,
      changes: new Map(),
      idle: setTimeout(() => this.#stop(language), idleLimitMs).unref(),
      queue: Promise.resolve(),
    };
    this.#running.set(language, server);
    client.then(
      () => this.#failed.delete(language),
      () => {
        this.#failed.add(language);
        this.#forget(language, server);
      },
    );
    return server;
  }

  #forget(language: Language, server: RunningServer) {
    clearTimeout(server.idle);
    if (this.#running.get(language) === server) {
      this.#running.delete(language);
    }
  }

  #stop(language: Language) {
    const server = this.#running.get(language);
    if (server) {
      this.#forget(language, server);
      server.client.then(
        (client) => client.stop(),
        () => undefined,
      );
    }
  }

  #watch() {
    if (this.#watcher) {
      return;
    }
    const watcher = watch(
      this.root,
      { recursive: true, ignore: (path) => ignored.test(path) },
      (event, name) => {
        // The filter does not see every path on macOS.
        if (name === null || ignored.test(name)) {
          return;
        }
        if (dependencies.test(name)) {
          this.#stop('typescript');
          return;
        }
        if (!languageOf(name) && extname(name) !== '.json') {
          return;
        }
        const path = join(this.root, name);
        const type = !existsSync(path)
          ? FileChangeType.Deleted
          : event === 'rename'
            ? FileChangeType.Created
            : FileChangeType.Changed;
        this.noteChange(path, type);
      },
    );
    // Without a watcher the answers can be out of date, but they still help.
    watcher.on('error', () => watcher.close());
    watcher.unref();
    this.#watcher = watcher;
  }
}
