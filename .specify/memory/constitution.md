<!--
Sync Impact Report
- Version change: unversioned template → 1.0.0
- Modified principles (template placeholder → new title):
  - [PRINCIPLE_1_NAME] → I. No Code Comments (NON-NEGOTIABLE)
  - [PRINCIPLE_2_NAME] → II. Thin Wrapper Over pi
  - [PRINCIPLE_3_NAME] → III. Strict TypeScript
  - [PRINCIPLE_4_NAME] → IV. Tested Behavior
  - [PRINCIPLE_5_NAME] → V. Simplicity
- Added sections: Technology Constraints, Development Workflow, Governance
- Removed sections: none
- Dependent artifacts: plan, spec and tasks templates read this file at runtime; not modified
- Deferred TODOs: none
-->

# Agent Constitution

## Core Principles

### I. No Code Comments (NON-NEGOTIABLE)

- Project-owned code and configuration MUST contain no comments. This covers TypeScript,
  JavaScript, Nix, YAML, shell and any other file under version control that the project
  authors, in every comment form: line, block, JSDoc and inline.
- Comment-syntax directives such as `// @ts-expect-error`, `// oxlint-disable` or
  `/* istanbul ignore */` are comments and are banned. Fix the underlying type or lint issue,
  or change the tool configuration in `vite.config.ts` or `tsconfig.json`.
- The hashbang line (`#!/usr/bin/env node`) is not a comment and is allowed.
- Generated or tool-owned files are exempt: `dist/`, `node_modules/`, lockfiles and Spec Kit
  scaffolding under `.specify/` and `.pi/prompts/`.
- Intent MUST be carried by names, types, small functions and tests. Context that does not fit
  there belongs in `README.md`, specs or commit messages.

Rationale: comments drift from the code they describe. Banning them forces self-explanatory
code and keeps explanations where they are versioned with the decision.

### II. Thin Wrapper Over pi

- `cli.ts` MUST stay a thin launcher around `@earendil-works/pi-coding-agent`: set environment,
  run pi's setup and call `main` with the bundled extension factories.
- New behavior MUST be added as an extension registered in `extensions/index.ts`, not by
  patching or forking pi.
- Reliance on undocumented pi internals MUST be guarded with a runtime check that fails loudly,
  as `cli.ts` does for `setupCli`.

Rationale: keeping pi upgradable is the main maintenance cost of this project.

### III. Strict TypeScript

- Code MUST compile under the strict options in `tsconfig.json`, including
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `erasableSyntaxOnly`.
- Code MUST be ESM, use `node:` imports, `.ts` import extensions and `import type` for
  type-only imports.
- Values from untyped boundaries (dynamic imports, environment, JSON) MUST be narrowed with type
  guards, not unchecked casts.

Rationale: the compiler is the main reviewer for a single-maintainer project.

### IV. Tested Behavior

- Every extension and every change to `cli.ts` behavior MUST have tests under `tests/` using
  `vite-plus/test`.
- `vp run test` (build, then tests with coverage) MUST pass before a change is merged.

Rationale: tests document behavior now that comments cannot.

### V. Simplicity

- Implement only what a current requirement needs. Speculative options, abstractions and
  extension points MUST NOT be added.
- Dependencies MUST be justified; `vp run knip` MUST report no unused files, exports or
  dependencies.

Rationale: less code means less to keep compatible with pi releases.

## Technology Constraints

- Runtime and tooling: Node.js 26 and pnpm 12, provided by `nix develop` or direnv.
- Toolchain: Vite+ (`vp`) for build, test, lint and format. Tests import from
  `vite-plus/test`; scripts run with `vpx`.
- Distribution: the npm package `@devastion/agent` (`dist/cli.mjs`) and the Nix flake
  (package, overlay and Home Manager module).
- Generated output (`dist/`) and lockfiles MUST be regenerated, never edited by hand.

## Development Workflow

- Before a change is merged, `vp run check`, `vp run test` and `vp run knip` MUST pass.
- Reviews MUST reject any diff that adds a comment to project-owned code or configuration.
- Commit subjects are imperative, sentence case, without type prefix or trailing period.

## Governance

- This constitution supersedes other project practices. Where `AGENTS.md`, specs or plans
  conflict with it, the constitution wins.
- Amendments are made by editing this file through `/speckit.constitution`, with a Sync Impact
  Report describing the change and a version bump.
- Versioning follows semantic versioning: MAJOR for removing or redefining a principle, MINOR
  for adding a principle or section or materially expanding guidance, PATCH for wording fixes.
- Every plan's Constitution Check and every review MUST verify compliance with all principles.
  Any exception MUST be justified in the plan's Complexity Tracking table.

**Version**: 1.0.0 | **Ratified**: 2026-12-19 | **Last Amended**: 2026-12-19
