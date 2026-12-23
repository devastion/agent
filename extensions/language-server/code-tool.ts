import { realpathSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorMessage } from '@devastion/lib/diagnostics';
import { isSshRouted } from '@devastion/lib/events';
import { startServerProcess } from '@devastion/lib/execution';
import {
  captureThrough,
  isFileMutationTool,
  pathFromToolInput,
  classifyProjectFile,
  projectRelativePath,
  resolveToolPath,
} from '@devastion/lib/files';
import {
  isTrustedWorkspace,
  sessionSecretMask,
} from '@devastion/lib/permissions';
import type { Sandbox } from '@devastion/lib/permissions';
import {
  displayLabel,
  linesComponent,
  renderToolText,
  renderToolTitle,
} from '@devastion/lib/ui';
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionToolContext,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';
import { FileChangeType } from 'vscode-languageserver-protocol/node';
import type { Diagnostic, Location } from 'vscode-languageserver-protocol/node';
import { beforeAbort, UnversionedDiagnosticsError } from './client.ts';
import type { LanguageClient } from './client.ts';
import { applyEdits, uniqueReplacements } from './rename-edits.ts';
import {
  findSymbol,
  kindName,
  limitLines,
  messageText,
  newErrors,
  outline,
} from './symbols-and-diagnostics.ts';
import { languageOf, languages, LanguageServers } from './server-pool.ts';
import type { Language } from './server-pool.ts';

const requestLimitMs = 30_000;

const editLimitMs = 2000;
const errorLimit = 10;
const locationLimit = 100;
const symbolLimit = 200;

const sourceFileLimit = 20;
const renameFileLimit = 100;
const previewLines = 10;

const parameters = Type.Object({
  action: Type.Enum(['definition', 'references', 'symbols', 'rename'], {
    type: 'string',
  }),
  path: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        'File that contains the symbol. With symbols: the file to outline.',
    }),
  ),
  symbol: Type.Optional(
    Type.String({
      minLength: 1,
      description:
        'Name as written in the file. With symbols: search the project for this name instead.',
    }),
  ),
  line: Type.Optional(
    Type.Integer({
      minimum: 1,
      description: 'Line that contains the symbol. Required for rename.',
    }),
  ),
  newName: Type.Optional(
    Type.String({ minLength: 1, description: 'New name for rename.' }),
  ),
});

type Arguments = Static<typeof parameters>;

interface SourceFile {
  readonly path: string;
  readonly language: Language;
  readonly text: string;
}

function open(client: LanguageClient, root: string, file: SourceFile) {
  const { files } = languages[file.language];
  return client.show(
    join(root, file.path),
    files[extname(file.path)] ?? file.language,
    file.text,
  );
}

export default function code(pi: ExtensionAPI, sandbox?: Sandbox): void {
  const mask = (text: string) => sessionSecretMask(pi.events).mask(text);

  const known = new Map<string, Promise<ReadonlyArray<Diagnostic>>>();
  const renames = new Set<string>();
  const warned = new Set<Language>();
  let servers: LanguageServers | undefined;

  let lastPath: string | undefined;

  function serversFor(context: ExtensionContext): LanguageServers {
    const root = realpathSync(context.cwd);
    if (servers?.root !== root) {
      servers?.close();
      known.clear();
      lastPath = undefined;
      servers = new LanguageServers(root, (program, args, cwd) =>
        sandbox
          ? sandbox.server(program, args, cwd)
          : startServerProcess(program, args, { cwd }),
      );
    }
    return servers;
  }

  async function readSource(
    context: ExtensionContext,
    path: string,
    signal?: AbortSignal,
  ) {
    const state = await classifyProjectFile(context.cwd, path);
    if (state === 'missing') {
      return undefined;
    }
    if (state !== 'file') {
      throw new Error(`Cannot use ${path}. Give an ordinary project file.`);
    }
    const snapshot = await captureThrough(
      sandbox,
      context.cwd,
      path,
      context,
      signal,
    );
    if (!snapshot) {
      throw new Error(`Cannot read ${path}.`);
    }
    return snapshot.bytes === null
      ? undefined
      : {
          text: Buffer.from(snapshot.bytes, 'base64').toString('utf8'),
          digest: snapshot.digest,
        };
  }

  async function readText(
    context: ExtensionContext,
    path: string,
    signal?: AbortSignal,
  ) {
    return (await readSource(context, path, signal))?.text;
  }

  async function openTarget(
    context: ExtensionContext,
    { path: input, action }: Arguments,
    signal: AbortSignal,
  ): Promise<SourceFile> {
    const path = input && projectRelativePath(context.cwd, input);
    if (!path) {
      throw new Error(`Provide the path of a project file for ${action}.`);
    }
    const language = languageOf(path);
    if (!language) {
      throw new Error('Only TypeScript, JavaScript and Nix are supported.');
    }
    const text = await readText(context, path, signal);
    if (text === undefined) {
      throw new Error(`${path} does not exist.`);
    }
    lastPath = path;
    return { path, language, text };
  }

  async function describePlaces(
    context: ExtensionContext,
    root: string,
    locations: ReadonlyArray<Location>,
    signal: AbortSignal,
  ): Promise<string> {
    const shown = locations.slice(0, locationLimit).map(({ uri, range }) => {
      const absolute = fileURLToPath(uri);
      return {
        absolute,
        path: projectRelativePath(root, absolute),
        line: range.start.line,
      };
    });
    const paths = [...new Set(shown.flatMap(({ path }) => path ?? []))];
    const sources = new Map<string, ReadonlyArray<string>>();
    for (const path of paths.slice(0, sourceFileLimit)) {
      const text = await readText(context, path, signal).catch(() => undefined);
      if (text !== undefined) {
        sources.set(path, text.split('\n'));
      }
    }
    const lines = shown.map(({ absolute, path, line }) => {
      const source = path && sources.get(path)?.[line]?.trim().slice(0, 200);
      return `${path ?? absolute}:${line + 1}${source ? `: ${source}` : ''}`;
    });
    const left = locations.length - shown.length;
    return [...lines, ...(left ? [`[${left} more left out]`] : [])].join('\n');
  }

  async function findPlaces(
    context: ExtensionContext,
    args: Arguments,
    signal: AbortSignal,
  ): Promise<string> {
    const file = await openTarget(context, args, signal);
    const { action, line, symbol } = args;
    if (!symbol) {
      throw new Error(`Provide the symbol for ${action}.`);
    }
    const positions = findSymbol(file.text, symbol, {
      language: file.language,
      line,
    });
    if (!positions.length) {
      throw new Error(
        `${symbol} is not in ${file.path}${line === undefined ? '' : ` on line ${line}`}.`,
      );
    }
    const { root } = serversFor(context);
    const locations = await serversFor(context).use(
      file.language,
      signal,
      async (client) => {
        await open(client, root, file);
        const target = join(root, file.path);

        for (const position of positions) {
          const found =
            action === 'definition'
              ? await client.definition(target, position, signal)
              : await client.references(target, position, signal);
          if (found.length) {
            return found;
          }
        }
        return [];
      },
    );
    return locations.length
      ? describePlaces(context, root, locations, signal)
      : `No ${action} found for ${symbol}.`;
  }

  async function listSymbols(
    context: ExtensionContext,
    args: Arguments,
    signal: AbortSignal,
  ): Promise<string> {
    const { root } = serversFor(context);
    const { symbol } = args;
    if (!symbol) {
      const file = await openTarget(context, args, signal);
      const symbols = await serversFor(context).use(
        file.language,
        signal,
        async (client) => {
          await open(client, root, file);
          return client.fileSymbols(join(root, file.path), signal);
        },
      );
      return limitLines(outline(symbols), symbolLimit) || 'No symbols found.';
    }

    const path = args.path ?? lastPath;
    if (!path) {
      throw new Error(
        'Also provide the path of any source file, so that its project is loaded.',
      );
    }
    const file = await openTarget(context, { ...args, path }, signal);
    const symbols = await serversFor(context).use(
      file.language,
      signal,
      async (client) => {
        await open(client, root, file);
        return client.projectSymbols(symbol, signal);
      },
    );
    return (
      limitLines(
        symbols.map(({ name, kind, location, containerName }) => {
          const path = fileURLToPath(location.uri);
          const line = 'range' in location ? location.range.start.line + 1 : 1;
          return `${projectRelativePath(root, path) ?? path}:${line}: ${kindName(kind)} ${name}${containerName ? ` in ${containerName}` : ''}`;
        }),
        locationLimit,
      ) || 'No symbols found.'
    );
  }

  async function planRename(
    context: ExtensionContext,
    args: Arguments,
    signal: AbortSignal,
  ) {
    const file = await openTarget(context, args, signal);
    const { symbol, line, newName } = args;
    if (!symbol || line === undefined || !newName) {
      throw new Error('Provide path, line, symbol and newName for rename.');
    }
    const [position] = findSymbol(file.text, symbol, {
      language: file.language,
      line,
    });
    if (!position) {
      throw new Error(`${symbol} is not in ${file.path} on line ${line}.`);
    }
    const { root } = serversFor(context);
    const changes = await serversFor(context).use(
      file.language,
      signal,
      async (client, changed) => {
        await open(client, root, file);
        const plan = await client.rename(
          join(root, file.path),
          position,
          newName,
          signal,
        );
        // Unopened files can lack a server version, even in a versioned edit.
        if ([...plan.keys()].some(changed)) {
          throw new Error('A file changed during rename. Try again.');
        }
        return plan;
      },
    );
    if (!changes.size) {
      throw new Error(`Cannot rename ${symbol} here.`);
    }
    if (changes.size > renameFileLimit) {
      throw new Error(
        `The rename changes ${changes.size} files. The limit is ${renameFileLimit}.`,
      );
    }
    const plan = [];
    for (const [absolute, { expected, edits }] of changes) {
      signal.throwIfAborted();
      const path = projectRelativePath(root, absolute);
      if (!path || path.split('/').includes('node_modules')) {
        throw new Error(
          `The rename would change ${absolute}, which is not a file of this project.`,
        );
      }
      const source = await readSource(context, path, signal);
      if (!source) {
        throw new Error(`${path} does not exist.`);
      }
      const { text, digest } = source;
      if (expected !== undefined && expected !== text) {
        throw new Error(`${path} changed during rename. Try again.`);
      }
      plan.push({
        path,
        digest,
        count: edits.length,
        edits: uniqueReplacements(text, applyEdits(text, edits, symbol)),
      });
    }
    return plan;
  }

  async function rename(
    id: string,
    context: ExtensionToolContext,
    args: Arguments,
    signal: AbortSignal,
  ): Promise<string> {
    const plan = await planRename(context, args, signal);
    const check = async ({
      path,
      digest,
    }: {
      path: string;
      digest: string;
    }) => {
      const current = await captureThrough(
        sandbox,
        context.cwd,
        path,
        context,
        signal,
      );
      if (current?.digest !== digest) {
        throw new Error(`${path} changed during rename. Try again.`);
      }
    };
    // Validate the entire plan before the first write, then recheck after each nested call.
    for (const change of plan.toReversed()) {
      await check(change);
    }
    const done: Array<string> = [];
    renames.add(id);
    try {
      for (const change of plan) {
        const { path, count, edits } = change;
        try {
          if (done.length) {
            await check(change);
          }
          signal.throwIfAborted();
          const { result, isError } = await context.executeTool(
            'edit',
            { path, edits },
            { signal },
          );
          if (isError) {
            throw new Error(
              result.content
                .map((item) => (item.type === 'text' ? item.text : ''))
                .join('\n'),
            );
          }
        } catch (error) {
          const reason = errorMessage(error);
          const left = plan.slice(done.length).map((file) => file.path);
          throw new Error(
            `The rename stopped at ${path}: ${reason}\nChanged: ${done.join(', ') || 'nothing'}\nNot changed: ${left.join(', ')}`,
            { cause: error },
          );
        }
        done.push(`${path} (${count})`);
      }
    } finally {
      renames.delete(id);
    }
    return `Renamed ${args.symbol} to ${args.newName} in ${done.length} file${done.length === 1 ? '' : 's'}:\n${done.join('\n')}`;
  }

  function editedFile(
    event: { toolName: string; input: unknown },
    context: ExtensionContext,
  ) {
    const input = isFileMutationTool(event.toolName)
      ? pathFromToolInput(event.input)
      : undefined;
    const path =
      input &&
      projectRelativePath(context.cwd, resolveToolPath(input, context.cwd));
    const language = path ? languageOf(path) : undefined;
    return path &&
      language &&
      isTrustedWorkspace(context) &&
      !isSshRouted(pi.events) &&
      !serversFor(context).hasFailed(language)
      ? { path, language }
      : undefined;
  }

  function errorsInText(
    context: ExtensionContext,
    file: SourceFile,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<Diagnostic>> {
    const running = serversFor(context);
    return running.use(file.language, signal, async (client) => {
      await open(client, running.root, file);
      return client.diagnostics(join(running.root, file.path), signal);
    });
  }

  pi.on('tool_call', async (event, context) => {
    const file = editedFile(event, context);
    if (!file || renames.has(event.parentToolCallId ?? '')) {
      return;
    }
    const signal = AbortSignal.timeout(requestLimitMs);

    let text: string | undefined;
    try {
      text = await readText(context, file.path, signal);
    } catch {
      known.delete(file.path);
      return;
    }
    const before =
      text === undefined
        ? Promise.resolve([])
        : errorsInText(context, { ...file, text }, signal);
    before.catch(() => undefined);
    known.set(file.path, before);
  });

  pi.on('tool_result', async (event, context) => {
    const file = editedFile(event, context);
    if (!file || event.isError) {
      return undefined;
    }
    const running = serversFor(context);
    running.noteChange(join(running.root, file.path), FileChangeType.Changed);
    const before = known.get(file.path);
    if (!before || renames.has(event.parentToolCallId ?? '')) {
      return undefined;
    }
    const signal = AbortSignal.timeout(editLimitMs);
    try {
      const old = await beforeAbort(before, signal);
      const text = await readText(context, file.path, signal);
      if (text === undefined) {
        return undefined;
      }
      const errors = await errorsInText(context, { ...file, text }, signal);
      known.set(file.path, Promise.resolve(errors));
      const added = newErrors(old, errors).map(
        (error) =>
          `${file.path}:${error.range.start.line + 1}: ${messageText(error).slice(0, 400)}`,
      );
      if (!added.length) {
        return undefined;
      }
      return {
        content: [
          ...event.content,
          {
            type: 'text' as const,
            text: mask(
              `New errors in this file after the edit:\n${limitLines(added, errorLimit)}`,
            ),
          },
        ],
      };
    } catch (error) {
      if (
        error instanceof UnversionedDiagnosticsError &&
        !warned.has(file.language)
      ) {
        warned.add(file.language);
        context.ui.notify(error.message, 'warning');
      }
      return undefined;
    }
  });

  pi.on('session_shutdown', () => {
    servers?.close();
    servers = undefined;
    known.clear();
  });

  pi.registerTool({
    name: 'code',
    label: 'Code',
    promptSnippet: 'Find definitions and references, and rename symbols',
    description:
      'Ask the language server about TypeScript, JavaScript and Nix. Finds exact matches where grep finds text. definition and references take path and symbol, and a line if the name appears more than once. symbols outlines the file at path, or searches the project for a symbol. rename changes a symbol in all files of the project.',
    parameters,
    executionMode: 'sequential',
    async execute(id, args, signal, _update, context) {
      if (isSshRouted(pi.events)) {
        throw new Error('Code intelligence is unavailable over SSH.');
      }

      if (!isTrustedWorkspace(context)) {
        throw new Error('Code intelligence needs a trusted project.');
      }
      const limit = AbortSignal.any([
        AbortSignal.timeout(requestLimitMs),
        ...(signal ? [signal] : []),
      ]);
      const run = () => {
        switch (args.action) {
          case 'definition':
          case 'references':
            return findPlaces(context, args, limit);
          case 'symbols':
            return listSymbols(context, args, limit);
          case 'rename':
            return rename(id, context, args, limit);
        }
      };
      try {
        return {
          content: [{ type: 'text', text: mask(await run()) }],
          details: undefined,
        };
      } catch (error) {
        throw new Error(mask(errorMessage(error)), { cause: error });
      }
    },
    renderCall: ({ action, path, symbol }, theme) =>
      linesComponent((width) =>
        renderToolTitle(
          theme,
          'Code',
          displayLabel(mask([action, symbol, path].filter(Boolean).join(' '))),
          width,
        ),
      ),
    renderResult({ content }, { expanded }, theme, { isError }) {
      const lines = content
        .map((item) => (item.type === 'text' ? item.text : ''))
        .join('\n')
        .split('\n');
      const shown = expanded || isError ? lines : lines.slice(0, previewLines);
      const hidden = lines.length - shown.length;
      return renderToolText(
        theme,
        [
          {
            type: 'text',
            text: [...shown, ...(hidden ? [`… ${hidden} more`] : [])].join(
              '\n',
            ),
          },
        ],
        isError,
      );
    },
  });
}
