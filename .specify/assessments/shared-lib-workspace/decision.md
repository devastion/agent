# Decision: Shared `lib/` workspace package

- **Slug**: shared-lib-workspace
- **Decided**: 2026-12-20
- **Verdict**: go
- **Artifacts reviewed**: intake.md | research.md | problem.md | concept.md

## Scorecard

| Criterion | Rating | Justification |
|-----------|--------|---------------|
| Problem validity | adequate | Shared code has no home that ships. `.pi/lib/project-path.ts` already has 3 importers (`problem.md`, `research.md`). No `pi-tui` consumer exists yet, so the wider UI need stays unproven. |
| Evidence strength | adequate | Repo constraints are cited to files and lines (`research.md`: Data & Constraints). Demand is thin: the only user is the owner, and the UI need is an assumption. |
| Value vs. inaction | weak | Cost of inaction is near zero today: one helper, zero bundled extensions (`research.md`: Market & Context; `problem.md`: Cost of Inaction). The gain is future-facing. |
| Feasibility / appetite | strong | Option A is small (days). It starts with code that already has consumers, so knip and the constitution's Simplicity rule are satisfied (`concept.md`). |
| Strategic fit | adequate | Matches the owner's direction (workspace package used by `@devastion/agent`). Constitution §II and §V hold only if the package starts with existing code, as Option A does. |
| Risk posture | adequate | Packing is the main unresolved risk: a `workspace:*` runtime dependency would be external in `dist/cli.mjs` and break the npm package (`concept.md`: Rabbit holes). The pi `pi-tui` alias for the package is unverified. Both are named but not yet mitigated. |

## Verdict & Rationale

**Go**, scoped to Option A: a small private workspace package at `lib/`, used by `@devastion/agent`, seeded with the existing `project-path` helper that three project extensions already import.

Evidence strength and problem validity both meet the `adequate` bar, so the verdict is not forced to `needs-clarification`. Value is `weak`: the payoff is mostly the cost avoided when bundled extensions appear, and none exist yet. This is the decision's main caveat. Option A keeps the cost low enough (small appetite, no unused code) that the weak value does not justify more work.

Two risks must be resolved before implementation is complete, and `/speckit.specify` should treat them as acceptance criteria:
1. The packing mode. The package must not appear as an external runtime import in `dist/cli.mjs`. Verify with `vp pack` and inspect the tarball.
2. The `pi-tui` alias from `.pi/extensions`. Only relevant if the package later exports UI components.

## If go — Handoff to `/speckit.specify`

- **Problem**: Shared code for `@devastion/agent` and its extensions has no shipped home; the only shared helper lives in dev-only `.pi/lib/`.
- **Chosen approach**: Option A, a private pnpm workspace package at `lib/`, seeded with `project-path` (path helpers). `.pi/lib/` is replaced, not kept alongside.
- **In scope**: create the package; move `project-path` into it; point `@devastion/agent` and the three `.pi/extensions` importers at it; update `pnpm-workspace.yaml`, `tsconfig.json`, `knip.config.ts`, the coverage include in `vite.config.ts`, and the `nix/package.nix` fileset and `pnpmDeps` hash.
- **Out of scope**: `pi-tui` components; porting from `~/Projects/ai`; npm publication of the package; behavior changes to the three extensions; the `pi-extension-authoring` skill's note about `.pi/tests/`.
- **Success metrics**: 1 shared module with more than one consumer (baseline 0 shared workspace modules; `.pi/lib/` has 1 helper with 3 importers); `vp run check`, `vp run knip` and `vp run test` pass; the built `dist/cli.mjs` has no runtime import of the workspace package name.
- **Carried-forward open questions**:
  - Dependency type for `@devastion/agent`: dev dependency, or `deps.alwaysBundle` (`vp pack` keeps `dependencies` external by default, `node_modules/vite-plus/docs/config/pack.md:28`)?
  - Does pi's jiti loader apply its `pi-tui` alias to the package when loaded from `.pi/extensions`? Not verified.
  - Is the package private, or published with `@devastion/agent`? Current direction: private.
  - Should the `pi-extension-authoring` skill's statement about `.pi/tests/` and the Nix fileset be corrected? Outside this scope.
