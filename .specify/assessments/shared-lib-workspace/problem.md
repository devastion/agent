# Problem Definition: Shared code for `@devastion/agent` and its extensions

- **Slug**: shared-lib-workspace
- **Created**: 2026-12-20
- **Inputs used**: intake.md, research.md

## Problem Statement

The owner wants shared helpers and `pi-tui` UI components to be reused across `@devastion/agent` and its extensions. Today shared code only exists as `.pi/lib/` for project-local extensions. Shipped code in `extensions/` has no shared home, so any reuse would mean copying code or importing dev-only paths. The gap is real but has no current consumer: no bundled extension and no `pi-tui` import exists yet.

## Affected Users & Stakeholders

- **Users**: repository owner (sole maintainer) — writes and maintains extensions in `extensions/` and `.pi/extensions/`, and needs one place for shared code.
- **Stakeholders**: repository owner — decides scope and the shipped package contents. No other stakeholders found in the research.

## Goals

- One home for code shared between `@devastion/agent` and its extensions, including `pi-tui` components and helper functions.
- Shared code is reachable from shipped extensions and from project-local extensions without copying.

## Non-Goals

- Moving or changing the behavior of the existing `.pi/lib/project-path.ts` (open question below; not decided here).
- Porting components from `~/Projects/ai`.
- Publishing the shared package separately to npm.
- Building components before a concrete extension needs them.

## Success Metrics

- Number of shared modules imported by more than one consumer (baseline: 0 today; `.pi/lib/` has 1 helper, used by 3 files).
- Duplicate helper implementations across `extensions/` and `.pi/extensions/` (baseline: unknown, not measured).
- `vp run check`, `vp run knip` and `vp run test` pass with the package in place (baseline: passing before the change, not re-measured for this assessment).

## Cost of Inaction

Nothing breaks today. If a bundled extension needs a helper, the owner copies it or imports `.pi/lib/` from shipped code, which the Nix package and the shipped build do not cover. Duplication grows with each extension. The cost is moderate and rises with the number of bundled extensions, which is currently zero.

## Open Questions

- [NEEDS CLARIFICATION: Which bundled extensions will use shared `pi-tui` components, and when? Without a first consumer, the package risks failing `vp run knip` and the constitution's Simplicity principle.]
- [NEEDS CLARIFICATION: Should `.pi/lib/project-path.ts` move into the package? It is currently dev-only.]
- [NEEDS CLARIFICATION: Is the package private (like `@devastion/shared` in `~/Projects/ai`) or published with `@devastion/agent`? `package.json` publishes only `dist`.]
- [NEEDS CLARIFICATION: Does pi's `pi-tui` alias apply to a workspace package loaded from `.pi/extensions`? Not verified.]
- [NEEDS CLARIFICATION: Which Nix fileset, tsconfig, knip and coverage entries must change for the package? Confirm during shape.]
