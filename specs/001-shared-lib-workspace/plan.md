# Implementation Plan: Shared library workspace package

**Branch**: `001-shared-lib-workspace` (git: `spec/001-shared-lib-workspace`) | **Date**: 2026-12-20 | **Spec**: [spec.md](./spec.md)

## Summary

Create a private pnpm workspace package `@devastion/lib` at `lib/`, used by `@devastion/agent` as a dev dependency. Move the path helpers from `.pi/lib/project-path.ts` and the file-read helper from `speckit-hooks`, `nix-hash-reminder` and `speckit-status` into it, re-exported from the root barrel `@devastion/lib`; switch the three project extensions to import it, delete `.pi/lib/`, and wire the package into the workspace, TypeScript, tests, coverage, knip and the Nix build. The shipped CLI stays self-contained because `vp pack` inlines dev-dependency code (verified in [research.md R1](./research.md)).

## Technical Context

**Language/Version**: TypeScript 7.x (`typescript` in `devDependencies`), Node.js 26, ESM only
**Primary Dependencies**: none added. The package uses `node:` built-ins only. Tooling is already present: `vite-plus` 1.11.1 (`vp`), `knip` 6.56.2, `@earendil-works/pi-coding-agent` 1.10.0
**Storage**: N/A
**Testing**: `vite-plus/test` (Vitest) via `vp test run`; project-local extension tests via `.pi/tests/`
**Target Platform**: Node.js 26 on macOS and Linux (`nix/package.nix` platforms: unix)
**Project Type**: CLI package with pi extensions (bundled `extensions/` and project-local `.pi/extensions/`)
**Performance Goals**: N/A. The helpers are pure path functions called per tool call.
**Constraints**: no comments in project code (constitution I); the published `dist/cli.mjs` must not import the package by name (FR-007); `pnpm-lock.yaml` changes only through `vp`; Nix `pnpmDeps.hash` updated if the build reports a mismatch
**Scale/Scope**: 2 shared modules (`path`, `fs`), 3 importers each, 0 bundled consumers today

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                  | Check                                                                                                                                                                                                                      | Result |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| I. No Code Comments        | New `lib/` files and moved code carry no comments. The helpers are moved, not rewritten.                                                                                                                                   | Pass   |
| II. Thin Wrapper Over pi   | No pi patches. `cli.ts` and `extensions/index.ts` are unchanged. The package is shared helper code, not new CLI behavior.                                                                                                  | Pass   |
| III. Strict TypeScript     | `lib` is added to `tsconfig.json` `include`, so it gets the same strict options. Imports use `node:` and `.ts` extensions.                                                                                                 | Pass   |
| IV. Tested Behavior        | `lib/tests/path.test.ts` covers the module directly. `vp run test` includes it, and the extension tests in `.pi/tests/` keep covering the callers.                                                                         | Pass   |
| V. Simplicity              | No speculative modules. `project-path` and `fs` ship, and each has three or more real importers. knip per-workspace config reports unused exports (R4). The dev dependency is required by FR-001 and FR-002.               | Pass   |
| VI. Explicit Errors        | Path helpers return `undefined` for an expected non-match and throw nothing. `readTextIfExists` returns `undefined` for ENOENT and rethrows every other read error, so its one `catch` block only filters, never swallows. | Pass   |
| VII. Shared Code in `lib/` | Path helpers live in `src/path.ts`. The file-read helper used by three `.pi/extensions` lives in `src/fs.ts`. `lib` stays private, is a `workspace:*` dev dependency, and has tests in `lib/tests/`. No TUI components.    | Pass   |

**Gate result**: pass. No violations, so Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-shared-lib-workspace/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── agent-lib.md     # Phase 1 output: package manifest and subpath signatures
├── checklists/
│   └── requirements.md
├── spec.md
└── tasks.md             # Created by /speckit.tasks, not by this command
```

### Source Code (repository root)

```text
lib/                                  # NEW: private workspace package
├── package.json                      # @devastion/lib, exports "."
├── src/index.ts                      # root export
├── src/fs.ts                         # readTextIfExists, shared by three .pi/extensions
├── src/path.ts                       # moved from .pi/lib/project-path.ts, unchanged
└── tests/
    ├── fs.test.ts                    # NEW: direct tests for readTextIfExists
    └── path.test.ts                  # NEW: direct tests for the helpers

.pi/lib/                              # DELETED once nothing imports it (FR-005)
.pi/extensions/generated-guard.ts     # import from @devastion/lib
.pi/extensions/no-comments.ts         # same
.pi/extensions/speckit-status.ts      # same
.pi/extensions/speckit-hooks.ts       # readTextIfExists from @devastion/lib
.pi/extensions/nix-hash-reminder.ts   # readTextIfExists from @devastion/lib

package.json                          # devDependencies: "@devastion/lib": "workspace:*"
pnpm-workspace.yaml                   # add packages: ['lib']
tsconfig.json                         # include "lib"
vite.config.ts                        # test.include "lib/tests/**/*.test.ts"; coverage.include "lib/**/*.ts"
knip.config.ts                        # workspaces: '.' (current settings) and 'lib' (includeEntryExports, includeSubpathExports)
nix/package.nix                       # src fileset adds ../lib; pnpmDeps.hash if the build requires it
README.md                             # line 54: shared helpers live in lib/ (FR-011)
.pi/skills/pi-extension-authoring/SKILL.md   # line 14: point to lib/ (FR-011)
```

**Structure Decision**: one workspace package at `lib/`, with one root `exports` entry (`.` → `src/index.ts`) that re-exports every shared module. No other subpaths until a second entry point is needed. Tests live beside the package in `lib/tests/`, which the root test glob includes.

## Implementation order

1. Create `lib/package.json`, move the helpers to `src/path.ts`, and add `lib/tests/path.test.ts` (red-green: the test first, then the move).
2. Register the workspace: `pnpm-workspace.yaml`, then `vp add -D "@devastion/lib@workspace:*"`. Confirm `pnpm-lock.yaml` changes through `vp`.
3. Switch the three `.pi/extensions` imports and delete `.pi/lib/`.
4. Update `tsconfig.json`, `vite.config.ts` and `knip.config.ts`.
5. Run `vp run check`, `vp run knip`, `vp run test`, and quickstart scenarios 1–4.
6. Build and pack: quickstart scenario 5.
7. Update `nix/package.nix`; run quickstart scenario 6. Update `pnpmDeps.hash` only on a reported mismatch.
8. Update the documentation references (FR-011).

## Risks carried into implementation

- **Packing**: verified in a scratch project (R1), not yet in this repo. Quickstart scenario 5 is the real check.
- **pi loading**: verified by `.pi/tests/extension-wiring.test.ts` (R3), which must stay green.
- **knip**: the per-workspace flags are the only way to report unused package code (R4). Verify with the temporary-export test in quickstart scenario 4.
- **Nix hash**: the hash may or may not change; the build decides (R6).
- **Dirty index**: `generated-guard.ts` and its test were already staged before this feature started. Keep them out of the feature's commit unless they belong to it, and confirm with the owner.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations. The package is a requirement of FR-001, so it is not a constitution exception.
