import { SymbolKind } from 'vscode-languageserver-protocol/node';
import type {
  Diagnostic,
  DocumentSymbol,
  Position,
  SymbolInformation,
} from 'vscode-languageserver-protocol/node';
import { languages } from './server-pool.ts';
import type { Language } from './server-pool.ts';

const placeLimit = 5;

const kindNames = new Map<number, string>(
  Object.entries(SymbolKind).flatMap(([name, value]) =>
    typeof value === 'number' ? [[value, name.toLowerCase()]] : [],
  ),
);

export function kindName(kind: SymbolKind): string {
  return kindNames.get(kind) ?? 'symbol';
}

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

export function messageText({ message }: Diagnostic): string {
  return typeof message === 'string' ? message : message.value;
}

const errorKey = (error: Diagnostic) => `${error.code}\n${messageText(error)}`;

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

export function outline(
  symbols: ReadonlyArray<DocumentSymbol | SymbolInformation>,
  depth = 0,
): ReadonlyArray<string> {
  return symbols.flatMap((symbol) => {
    const range =
      'location' in symbol ? symbol.location.range : symbol.selectionRange;
    const line = `${'  '.repeat(depth)}${range.start.line + 1}: ${kindName(symbol.kind)} ${symbol.name}`;
    const children = 'children' in symbol ? (symbol.children ?? []) : [];

    const isContainer = depth === 0 && kindName(symbol.kind) !== 'function';
    return isContainer ? [line, ...outline(children, depth + 1)] : [line];
  });
}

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
