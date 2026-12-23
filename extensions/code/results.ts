import { SymbolKind } from 'vscode-languageserver-protocol/node';
import type {
  Diagnostic,
  DocumentSymbol,
  Position,
  SymbolInformation,
} from 'vscode-languageserver-protocol/node';
import { languages } from './servers.ts';
import type { Language } from './servers.ts';

/** Places to try when the caller names no line. */
const placeLimit = 5;

const kindNames = new Map<number, string>(
  Object.entries(SymbolKind).flatMap(([name, value]) =>
    typeof value === 'number' ? [[value, name.toLowerCase()]] : [],
  ),
);

/** Names the kind of a symbol, such as "function". */
export function kindName(kind: SymbolKind): string {
  return kindNames.get(kind) ?? 'symbol';
}

/** Finds where a name stands in the text, on one line or on the first few. */
export function findSymbol(
  text: string,
  symbol: string,
  { language, line }: { language: Language; line?: number | undefined },
): ReadonlyArray<Position> {
  const { nameCharacters } = languages[language];
  const pattern = new RegExp(
    `(?<![${nameCharacters}])${RegExp.escape(symbol)}(?![${nameCharacters}])`,
    'gu',
  );
  return text
    .split('\n')
    .flatMap((content, index) =>
      line === undefined || line === index + 1
        ? [...content.matchAll(pattern)].map((match) => ({
            line: index,
            character: match.index,
          }))
        : [],
    )
    .slice(0, placeLimit);
}

/** Gets the message of an error as text. */
export function messageText({ message }: Diagnostic): string {
  return typeof message === 'string' ? message : message.value;
}

// An edit moves later lines, so an error is the same if its text is.
const errorKey = (error: Diagnostic) => `${error.code}\n${messageText(error)}`;

/** Leaves out warnings and the errors that were there before the edit. */
export function newErrors(
  before: ReadonlyArray<Diagnostic>,
  after: ReadonlyArray<Diagnostic>,
): ReadonlyArray<Diagnostic> {
  const known = new Map<string, number>();
  for (const error of before) {
    known.set(errorKey(error), (known.get(errorKey(error)) ?? 0) + 1);
  }
  return after.filter((error) => {
    const left = known.get(errorKey(error)) ?? 0;
    known.set(errorKey(error), left - 1);
    return error.severity === 1 && left <= 0;
  });
}

/** Lists the symbols of a file by line, with their members. */
export function outline(
  symbols: ReadonlyArray<DocumentSymbol | SymbolInformation>,
  depth = 0,
): ReadonlyArray<string> {
  return symbols.flatMap((symbol) => {
    const range =
      'location' in symbol ? symbol.location.range : symbol.selectionRange;
    const line = `${'  '.repeat(depth)}${range.start.line + 1}: ${kindName(symbol.kind)} ${symbol.name}`;
    const children = 'children' in symbol ? (symbol.children ?? []) : [];
    // The locals of functions would hide the structure of the file.
    const isContainer = depth === 0 && kindName(symbol.kind) !== 'function';
    return isContainer ? [line, ...outline(children, depth + 1)] : [line];
  });
}

/** Joins lines and says how many are left out. */
export function limitLines(
  lines: ReadonlyArray<string>,
  limit: number,
): string {
  return lines.length > limit
    ? [
        ...lines.slice(0, limit),
        `[${lines.length - limit} more left out]`,
      ].join('\n')
    : lines.join('\n');
}
