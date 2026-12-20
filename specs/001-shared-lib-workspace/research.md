# Research: Shared library workspace package

**Feature**: [spec.md](./spec.md) | **Date**: 2026-12-20

Each item resolves an unknown from the plan's Technical Context or from the assessment in `.specify/assessments/shared-lib-workspace/`.

## R1. How the shipped CLI stays free of the private package (FR-006, FR-007, SC-004)

- **Decision**: `@devastion/agent` declares the package as a **dev dependency** (`"@devastion/lib": "workspace:*"` in `devDependencies`). `vp pack` then inlines any code that `cli.ts` or `extensions/` imports from it. No `deps.alwaysBundle` setting is needed.
- **Rationale**: Tested on 2026-12-20 with the installed `vp pack` (vite-plus 1.11.1) in a scratch project that had one package in `dependencies` and one in `devDependencies`, each exporting a raw `.ts` file. Output: `import { depa } from "depa/x";` stayed external, and `devb`'s code was inlined (`// node_modules/devb/x.ts`). The docs agree: `deps.alwaysBundle` forces bundling "even if listed in `dependencies`" (`node_modules/vite-plus/docs/config/pack.md:28`), which implies `dependencies` are external by default. As a dev dependency, the package is also dropped by `pnpm prune --prod` in `nix/package.nix:68`. `installPhase` then removes the remaining workspace link explicitly (`nix/package.nix:69`), and that `rm` stays. The published `package.json` never lists it under `dependencies`.
- **Alternatives considered**:
  - `dependencies` + `deps.alwaysBundle: ['@devastion/lib']`: works, but the published `package.json` would still list a `workspace:*` dependency that pnpm rewrites to a version that does not exist on npm, so `npm install` would fail. Rejected.
  - Publishing the package: excluded by the spec (FR-006).

## R2. Package shape and module format

- **Decision**: `lib/package.json` with `name: "@devastion/lib"`, `private: true`, `type: "module"` and an `exports` map pointing at raw `.ts` files (`".": "./src/index.ts"`). No build step and no runtime dependencies; the module uses only `node:` built-ins.
- **Rationale**: Same shape as the maintainer's working `@devastion/shared` in `~/Projects/ai/packages/shared/package.json`. Every consumer already handles TypeScript source: vite/vitest for tests, `vp pack` for `dist/`, pi's jiti loader for `.pi/extensions` (`docs/extensions.md`: "Extensions are loaded via jiti, so TypeScript works without compilation"), and `tsc` under `moduleResolution: nodenext` with `allowImportingTsExtensions` (`tsconfig.json:7,19`). A root barrel `src/index.ts` was chosen by the maintainer over per-module subpaths; knip still reports unused exports (R4).
- **Alternatives considered**: per-module subpath exports (superseded: the maintainer chose a root barrel); a compiled package with its own build (rejected: an extra build step with no consumer that needs it).
- **Name**: `@devastion/lib` follows the maintainer's `@devastion/` scope and avoids `@devastion/shared`, which is taken in the sibling repo. It is cheap to rename before merge.

## R3. Does pi load `.pi/extensions` that import the workspace package?

- **Decision**: Yes, through Node resolution of the `node_modules/@devastion/lib` symlink. Verified by the existing `.pi/tests/extension-wiring.test.ts`, which loads every project extension through pi's own `discoverAndLoadExtensions` and asserts `result.errors` is empty.
- **Rationale**: pi's loader only aliases its own host packages (`pi-coding-agent/dist/core/extensions/loader.js:56-76`). Other specifiers resolve normally from the extension file, as with npm dependencies (`docs/extensions.md`: "imports from `node_modules/` are resolved automatically"). The symlink resolves to `lib/project-path.ts`, which is outside `node_modules`, so no TypeScript-in-`node_modules` restriction applies. The `pi-tui` alias question from the assessment does not apply yet: this feature adds no UI code (FR-012).
- **Alternatives considered**: relative imports into `../../lib/` from `.pi/extensions` (rejected: they bypass the package boundary the spec asks for, FR-004).

## R4. knip with a second workspace (FR-009, FR-012)

- **Decision**: Replace the root-only config in `knip.config.ts` with a `workspaces` map. Key `'.'` keeps the current `entry` and `ignoreDependencies`. Key `lib` sets `includeEntryExports: true` and `includeSubpathExports: true`, so an unused export or subpath in the package is reported.
- **Rationale**: Installed knip 6.56.2 reads per-workspace config when a `workspaces` key exists (`knip/dist/ConfigurationChief.js:355-362`) and supports both flags per workspace (`ConfigurationChief.js:402-404`; `schema.json` `includeEntryExports`, `includeSubpathExports`). Without them, knip treats `exports` targets as entry files and does not report their unused exports, so FR-012 would go unchecked.
- **Verification during implementation**: add a temporary unused export to the package, confirm `vp run knip` reports it, then remove it.
- **Alternatives considered**: keeping the flat config (rejected: unused package code would pass silently).

## R5. Tests, coverage and type checking (FR-008)

- **Decision**: Tests in `lib/tests/path.test.ts`. Add `lib/tests/**/*.test.ts` to `test.include` and `lib/**/*.ts` to `coverage.include` in `vite.config.ts`. Add `lib` to `tsconfig.json` `include`.
- **Rationale**: `.pi/lib/project-path.ts` has no direct tests today; it is covered only through the three extensions' tests. The spec requires direct tests for shared code. Keeping the tests next to the package matches the `.pi/tests` convention for `.pi/` code, and one root tsconfig keeps one strict setting for all code (constitution III). Vitest excludes test files from coverage by default.
- **Alternatives considered**: tests under root `tests/` (rejected: constitution IV reserves that for `extensions/` and `cli.ts`); a separate `lib/tsconfig.json` (rejected: duplicates compiler options).

## R6. Nix package (FR-010, SC-005)

- **Decision**: Add `../lib` to the `src` fileset in `nix/package.nix`, run `vp install`, then follow `.pi/skills/nix-package-hash/SKILL.md`: `nix build .#agent -L`, and update `pnpmDeps.hash` only if the build reports a mismatch.
- **Rationale**: `pnpm install` in the build reads `pnpm-workspace.yaml`. Without `lib/package.json` in the source, the workspace link cannot be created. The package adds no external tarball, so the fetched store may not change and the hash may stay valid. That is not assumed: the build decides.
- **Alternatives considered**: none. The fileset is an explicit list (`nix/package.nix:21-32`).

## R7. Workspace registration and dependency commands

- **Decision**: Add `packages: ['lib']` to `pnpm-workspace.yaml`. Add the dependency with `vp add -D "@devastion/lib@workspace:*"`, which updates `package.json` and `pnpm-lock.yaml` together.
- **Rationale**: The constitution requires dependency changes through `vp` (Technology Constraints) and forbids hand edits to the lockfile; `generated-guard` blocks them.
- **Alternatives considered**: hand-editing `package.json` followed by `vp install` (acceptable fallback if `vp add` rejects the `workspace:` protocol).
