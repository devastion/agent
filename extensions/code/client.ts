import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ServerProcess } from '@devastion/lib';
import {
  CancellationTokenSource,
  ConfigurationRequest,
  createProtocolConnection,
  DefinitionRequest,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  DocumentDiagnosticRequest,
  DocumentSymbolRequest,
  InitializedNotification,
  InitializeRequest,
  PublishDiagnosticsNotification,
  ReferencesRequest,
  RegistrationRequest,
  RenameRequest,
  StreamMessageReader,
  StreamMessageWriter,
  WorkDoneProgressCreateRequest,
  WorkspaceSymbolRequest,
} from 'vscode-languageserver-protocol/node';
import type {
  Diagnostic,
  DocumentSymbol,
  FileEvent,
  Location,
  Position,
  ProtocolConnection,
  ProtocolRequestType,
  RequestParam,
  ServerCapabilities,
  SymbolInformation,
  WorkspaceEdit,
  WorkspaceSymbol,
} from 'vscode-languageserver-protocol/node';

interface OpenDocument {
  version: number;
  text: string;
  /** The errors a server sent for this version without being asked. */
  pushed: ReadonlyArray<Diagnostic> | undefined;
}

/** Server settings. Without aliases a rename also changes the importing files. */
const typescriptSettings = { preferences: { useAliasesForRenames: false } };

/** Waits for the work until the signal aborts. The work itself goes on. */
export async function beforeAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const cancel = () => reject(new Error('The language server took too long.'));
  if (signal.aborted) {
    cancel();
  }
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** Talks to one language server and keeps its open files current. */
export class LanguageClient {
  readonly #connection: ProtocolConnection;
  readonly #process: ServerProcess;
  readonly #capabilities: ServerCapabilities;
  readonly #documents: Map<string, OpenDocument>;
  readonly #pushes: Set<() => void>;

  private constructor(
    connection: ProtocolConnection,
    process: ServerProcess,
    capabilities: ServerCapabilities,
    documents: Map<string, OpenDocument>,
    pushes: Set<() => void>,
  ) {
    this.#connection = connection;
    this.#process = process;
    this.#capabilities = capabilities;
    this.#documents = documents;
    this.#pushes = pushes;
    void process.ended.then(() => connection.dispose());
  }

  static async start(
    process: ServerProcess,
    root: string,
    signal: AbortSignal,
  ): Promise<LanguageClient> {
    const connection = createProtocolConnection(
      new StreamMessageReader(process.output),
      new StreamMessageWriter(process.input),
    );
    const documents = new Map<string, OpenDocument>();
    const pushes = new Set<() => void>();
    // The process reports why it ended, so stream errors add nothing.
    connection.onError(() => undefined);
    connection.onRequest(ConfigurationRequest.type, ({ items }) =>
      items.map(({ section }) =>
        section === 'typescript' ? typescriptSettings : {},
      ),
    );
    connection.onRequest(RegistrationRequest.type, () => undefined);
    connection.onRequest(WorkDoneProgressCreateRequest.type, () => undefined);
    connection.onNotification(
      PublishDiagnosticsNotification.type,
      ({ uri, version, diagnostics }) => {
        const document = documents.get(fileURLToPath(uri));
        // nixd repeats errors without a version, and they can be of old text.
        if (document && version === document.version) {
          document.pushed = diagnostics;
          for (const notify of pushes) {
            notify();
          }
        }
      },
    );
    connection.listen();
    const uri = pathToFileURL(root).href;
    try {
      const { capabilities } = await beforeAbort(
        Promise.race([
          connection.sendRequest(InitializeRequest.type, {
            // The sandbox refuses the check for a living parent, and nixd
            // would exit. A closed input stops the servers as well.
            processId: null,
            rootUri: uri,
            workspaceFolders: [{ uri, name: basename(root) }],
            capabilities: {
              workspace: { configuration: true, workspaceFolders: true },
              textDocument: {
                diagnostic: {},
                documentSymbol: { hierarchicalDocumentSymbolSupport: true },
                publishDiagnostics: { versionSupport: true },
              },
            },
          }),
          process.ended.then((reason) => {
            throw new Error(reason);
          }),
        ]),
        signal,
      );
      await connection.sendNotification(InitializedNotification.type, {});
      return new LanguageClient(
        connection,
        process,
        capabilities,
        documents,
        pushes,
      );
    } catch (error) {
      connection.dispose();
      process.stop();
      throw error;
    }
  }

  stop(): void {
    this.#process.stop();
  }

  /** Opens the file, or replaces its text if it is open. */
  async show(path: string, languageId: string, text: string): Promise<void> {
    const uri = pathToFileURL(path).href;
    const document = this.#documents.get(path);
    if (!document) {
      this.#documents.set(path, { version: 1, text, pushed: undefined });
      await this.#connection.sendNotification(
        DidOpenTextDocumentNotification.type,
        { textDocument: { uri, languageId, version: 1, text } },
      );
    } else if (document.text !== text) {
      document.version++;
      document.text = text;
      document.pushed = undefined;
      await this.#connection.sendNotification(
        DidChangeTextDocumentNotification.type,
        {
          textDocument: { uri, version: document.version },
          contentChanges: [{ text }],
        },
      );
    }
  }

  /** Says which files changed on disk. Closing them drops their old text. */
  async filesChanged(changes: ReadonlyArray<FileEvent>): Promise<void> {
    for (const { uri } of changes) {
      if (this.#documents.delete(fileURLToPath(uri))) {
        await this.#connection.sendNotification(
          DidCloseTextDocumentNotification.type,
          { textDocument: { uri } },
        );
      }
    }
    if (changes.length) {
      await this.#connection.sendNotification(
        DidChangeWatchedFilesNotification.type,
        { changes: [...changes] },
      );
    }
  }

  /** Gets the problems in an open file. */
  async diagnostics(
    path: string,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<Diagnostic>> {
    if (this.#capabilities.diagnosticProvider) {
      const report = await this.#request(
        DocumentDiagnosticRequest.type,
        { textDocument: { uri: pathToFileURL(path).href } },
        signal,
      );
      return report.kind === 'full' ? report.items : [];
    }
    const { promise, resolve } =
      Promise.withResolvers<ReadonlyArray<Diagnostic>>();
    const check = () => {
      const pushed = this.#documents.get(path)?.pushed;
      if (pushed) {
        resolve(pushed);
      }
    };
    this.#pushes.add(check);
    try {
      check();
      return await beforeAbort(promise, signal);
    } finally {
      this.#pushes.delete(check);
    }
  }

  async definition(
    path: string,
    position: Position,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<Location>> {
    this.#require('definitionProvider', 'find definitions');
    const found = await this.#request(
      DefinitionRequest.type,
      { textDocument: { uri: pathToFileURL(path).href }, position },
      signal,
    );
    const items = Array.isArray(found) ? found : found ? [found] : [];
    return items.map((item) =>
      'targetUri' in item
        ? { uri: item.targetUri, range: item.targetSelectionRange }
        : item,
    );
  }

  async references(
    path: string,
    position: Position,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<Location>> {
    this.#require('referencesProvider', 'find references');
    return (
      (await this.#request(
        ReferencesRequest.type,
        {
          textDocument: { uri: pathToFileURL(path).href },
          position,
          context: { includeDeclaration: true },
        },
        signal,
      )) ?? []
    );
  }

  async rename(
    path: string,
    position: Position,
    newName: string,
    signal: AbortSignal,
  ): Promise<WorkspaceEdit | undefined> {
    this.#require('renameProvider', 'rename');
    return (
      (await this.#request(
        RenameRequest.type,
        { textDocument: { uri: pathToFileURL(path).href }, position, newName },
        signal,
      )) ?? undefined
    );
  }

  async fileSymbols(
    path: string,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<DocumentSymbol | SymbolInformation>> {
    this.#require('documentSymbolProvider', 'list the symbols of a file');
    return (
      (await this.#request(
        DocumentSymbolRequest.type,
        { textDocument: { uri: pathToFileURL(path).href } },
        signal,
      )) ?? []
    );
  }

  async projectSymbols(
    query: string,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<SymbolInformation | WorkspaceSymbol>> {
    this.#require('workspaceSymbolProvider', 'search symbols in the project');
    return (
      (await this.#request(WorkspaceSymbolRequest.type, { query }, signal)) ??
      []
    );
  }

  #require(capability: keyof ServerCapabilities, action: string) {
    if (!this.#capabilities[capability]) {
      throw new Error(`This language server cannot ${action}.`);
    }
  }

  async #request<Params, Result, Partial, Failure, Options>(
    type: ProtocolRequestType<Params, Result, Partial, Failure, Options>,
    params: NoInfer<RequestParam<Params>>,
    signal: AbortSignal,
  ): Promise<Result> {
    const source = new CancellationTokenSource();
    try {
      return await beforeAbort(
        Promise.race([
          this.#connection.sendRequest(type, params, source.token),
          this.#process.ended.then((reason) => {
            throw new Error(`The language server ended. ${reason}`);
          }),
        ]),
        signal,
      );
    } finally {
      if (signal.aborted) {
        source.cancel();
      }
      source.dispose();
    }
  }
}
