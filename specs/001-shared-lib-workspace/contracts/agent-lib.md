# Contract: `@devastion/lib`

Interface that the workspace package offers to consumers in this repository. It is internal: not published, not a stable public API.

## Package manifest

`lib/package.json` must contain:

```json
{
  "name": "@devastion/lib",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

The root `package.json` must declare it under `devDependencies` as `"@devastion/lib": "workspace:*"` (see [research.md R1](../research.md)). It must never appear under `dependencies`.

## Root export `@devastion/lib`

Re-exports `src/path.ts` and `src/fs.ts`. The path helpers were moved unchanged from `.pi/lib/project-path.ts`; signatures and behavior must stay identical (FR-003).

```ts
export function projectPath(cwd: string, path: string): string | undefined;
export function pathInput(input: unknown): string | undefined;
export function readTextIfExists(path: string): Promise<string | undefined>;
```

### `projectPath(cwd, path)`

Returns `path` relative to `cwd` with `/` separators, or `undefined` if it is not strictly inside `cwd`.

| Input `path` (cwd `/repo`)         | Result      |
| ---------------------------------- | ----------- |
| `src/a.ts`                         | `src/a.ts`  |
| `/repo/src/a.ts`                   | `src/a.ts`  |
| `@src/a.ts` (leading `@` stripped) | `src/a.ts`  |
| `~/x` when home is `/repo`         | `x`         |
| `/repo` or `.`                     | `undefined` |
| `../other` or `/elsewhere/a.ts`    | `undefined` |

### `pathInput(input)`

Returns `input.path` when `input` is a non-null object with a string `path` property, else `undefined`.

| Input                  | Result      |
| ---------------------- | ----------- |
| `{ path: 'a.ts' }`     | `'a.ts'`    |
| `{ path: 1 }`          | `undefined` |
| `{}`, `null`, `'a.ts'` | `undefined` |

### `readTextIfExists(path)`

Returns the file's UTF-8 text, or `undefined` when the file does not exist (ENOENT). Every other read error is rethrown.

## Consumers bound by this contract

- `.pi/extensions/generated-guard.ts`: `pathInput`, `projectPath`
- `.pi/extensions/no-comments.ts`: `pathInput`, `projectPath`
- `.pi/extensions/speckit-status.ts`: `projectPath`, `readTextIfExists`
- `.pi/extensions/speckit-hooks.ts`: `readTextIfExists`
- `.pi/extensions/nix-hash-reminder.ts`: `readTextIfExists`
