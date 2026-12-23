import { basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ServerProcess } from '@devastion/lib/execution';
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
  TextEdit,
  WorkspaceSymbol,
} from 'vscode-languageserver-protocol/node';

interface OpenDocument {
  version: number;
  text: string;

  pushed: ReadonlyArray<Diagnostic> | 'unversioned' | undefined;
}

export class UnversionedDiagnosticsError extends Error {}

const typescriptSettings = { preferences: { useAliasesForRenames: false } };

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

export class LanguageClient {
  readonly #connection: ProtocolConnection;
  readonly #process: ServerProcess;
  readonly #capabilities: ServerCapabilities;
  readonly #documents: Map<string, OpenDocument>;
  readonly #pushes: Set<() => void>;
  #nextVersion = 1;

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

        if (
          document &&
          (version === undefined || version === document.version)
        ) {
          if (version === undefined) {
            // A late push for a closed version must not become the new baseline.
            document.pushed ??= 'unversioned';
          } else {
            document.pushed = diagnostics;
          }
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
            processId: null,
            rootUri: uri,
            workspaceFolders: [{ uri, name: basename(root) }],
            capabilities: {
              workspace: {
                configuration: true,
                workspaceFolders: true,
                workspaceEdit: { documentChanges: true },
              },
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
      await beforeAbort(
        connection.sendNotification(InitializedNotification.type, {}),
        signal,
      );
      return new LanguageClient(
        connection,
        process,
        capabilities,
        documents,
        pushes,
      );
    } catch (error) {
      connection.dispose();
      throw error;
    }
  }

  async show(path: string, languageId: string, text: string): Promise<void> {
    const uri = pathToFileURL(path).href;
    const document = this.#documents.get(path);
    if (!document) {
      const version = this.#nextVersion++;
      this.#documents.set(path, { version, text, pushed: undefined });
      await this.#connection.sendNotification(
        DidOpenTextDocumentNotification.type,
        { textDocument: { uri, languageId, version, text } },
      );
    } else if (document.text !== text) {
      document.version = this.#nextVersion++;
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
    const { promise, resolve, reject } =
      Promise.withResolvers<ReadonlyArray<Diagnostic>>();
    const check = () => {
      const pushed = this.#documents.get(path)?.pushed;
      if (pushed === 'unversioned') {
        reject(
          new UnversionedDiagnosticsError(
            'The language server did not provide a document version. Skipping edit diagnostics.',
          ),
        );
      } else if (pushed) {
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
  ) {
    this.#require('renameProvider', 'rename');
    const edit = await this.#request(
      RenameRequest.type,
      { textDocument: { uri: pathToFileURL(path).href }, position, newName },
      signal,
    );
    // Capture the exact text the server saw before another queued request can change it.
    const changes = new Map<
      string,
      { expected: string | undefined; edits: Array<TextEdit> }
    >();
    const add = (
      uri: string,
      edits: ReadonlyArray<TextEdit>,
      version: number | null,
    ) => {
      const target = fileURLToPath(uri);
      const document = this.#documents.get(target);
      if (version !== null && version !== document?.version) {
        throw new Error(
          `The rename refers to a different version of ${target}. Try again.`,
        );
      }
      const change = changes.get(target) ?? {
        expected: document?.text,
        edits: [],
      };
      change.edits.push(...edits);
      changes.set(target, change);
    };
    for (const [uri, edits] of Object.entries(edit?.changes ?? {})) {
      add(uri, edits, null);
    }
    for (const change of edit?.documentChanges ?? []) {
      if (!('textDocument' in change)) {
        throw new Error('The rename would also move files.');
      }
      const edits = change.edits.filter((item) => 'newText' in item);
      if (edits.length !== change.edits.length) {
        throw new Error('The rename includes unsupported snippets.');
      }
      add(change.textDocument.uri, edits, change.textDocument.version);
    }
    return changes;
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
