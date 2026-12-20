# Data Model: Shared library workspace package

**Feature**: [spec.md](./spec.md) | **Date**: 2026-12-20

This feature stores no data. The entities are code-organization units and the rules that govern them.

## Shared package

The private workspace package at `lib/`.

| Field        | Value                | Rule                                                                    |
| ------------ | -------------------- | ----------------------------------------------------------------------- |
| name         | `@devastion/lib`     | Scoped under `@devastion/` (R2).                                        |
| private      | `true`               | Never published (FR-006).                                               |
| type         | `module`             | ESM only (constitution III).                                            |
| exports      | `.` → `src/index.ts` | Root barrel re-exporting each shared module (maintainer decision).      |
| dependencies | none                 | Shared modules use `node:` built-ins only, until a consumer needs more. |

**Validation rules**

- Every exported subpath and every export in it has at least one importer outside the package (FR-012). knip checks this (R4).
- Every module has direct tests in `lib/tests/` (FR-008).
- No comments in any file (constitution I).

## Shared module

A `.ts` file in `lib/src/` re-exported from the root barrel (`src/index.ts`). Two modules in this feature: `project-path` helpers in `src/path.ts` and `readTextIfExists` in `src/fs.ts` (see [contracts/agent-lib.md](./contracts/agent-lib.md)).

## Consumer

Code that imports from the shared package.

| Consumer                | Location              | Ships in `dist/`?              | Current imports                                                                                                                                  |
| ----------------------- | --------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project-local extension | `.pi/extensions/*.ts` | No                             | `generated-guard`, `no-comments`, `speckit-status` → `project-path`; `speckit-status`, `speckit-hooks`, `nix-hash-reminder` → `readTextIfExists` |
| Bundled extension       | `extensions/*.ts`     | Yes, inlined by `vp pack` (R1) | none yet                                                                                                                                         |
| CLI entry               | `cli.ts`              | Yes, inlined                   | none                                                                                                                                             |

**Relationship**: `@devastion/agent` (root) → `devDependencies` → `@devastion/lib` (`workspace:*`). Consumers import by package subpath, never by relative path into `lib/`.

## Lifecycle of the existing helper

`.pi/lib/project-path.ts` → moved to `lib/src/path.ts` (FR-003) → three importers switch to `@devastion/lib` (FR-004) → `.pi/lib/` deleted (FR-005).
