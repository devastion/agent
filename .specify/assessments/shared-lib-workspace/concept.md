# Concept: Shared `lib/` workspace package

- **Slug**: shared-lib-workspace
- **Created**: 2026-12-20
- **Recommended option**: Option A — Workspace package seeded with real shared code

## Options

### Option A — Workspace package seeded with real shared code

- **Sketch**: Add a private pnpm workspace package at `<root>/lib/`, used by `@devastion/agent`. It starts with code that already has more than one consumer: the path helpers now in `.pi/lib/project-path.ts`, which three project-local extensions import. `pi-tui` components and further helpers join the package when the first extension that needs them is written, not before. The owner gets one place to put shared code from day one, and the package is never empty or unused.
- **Appetite**: small (days)
- **Trade-offs**:
  - Wins: meets the owner's direction (workspace package, used by `@devastion/agent`). `vp run knip` passes because the package has real importers. It replaces `.pi/lib/` instead of adding a second shared location.
  - Sacrifices: no ready-made `pi-tui` components yet. The first UI extension pays the cost of writing them.
  - Risks: config surface grows: `pnpm-workspace.yaml`, `package.json`, `tsconfig.json`, `knip.config.ts`, coverage in `vite.config.ts`, the `nix/package.nix` fileset, and a new `pnpmDeps` hash (research: Data & Constraints).
- **Rabbit holes**:
  - Packing: `vp pack` keeps packages listed in `dependencies` external by default (`node_modules/vite-plus/docs/config/pack.md:28`). A private `workspace:*` package in `dependencies` would end up as an external import in `dist/cli.mjs` and break the published npm package. Whether it must be a dev dependency, or forced into the bundle, has to be settled in the spec.
  - Moving helpers that are dev-only today into code that also ships. Shipped extensions could then depend on helpers whose tests live under `.pi/tests/`.
  - Nix: the package path must enter the fileset, and the lockfile change needs a new hash.

### Option B — Full shared UI library up front

- **Sketch**: Add the same workspace package, but fill it now with a set of `pi-tui` components (frames, tables, toasts, tokens, overlays) and helpers, possibly ported from `~/Projects/ai/apps/pi/lib/ui`, so future extensions can use them right away.
- **Appetite**: medium (weeks)
- **Trade-offs**:
  - Wins: UI building blocks are ready when extensions arrive, with a consistent look across them.
  - Sacrifices: builds for consumers that do not exist yet. This conflicts with constitution §V, and `vp run knip` would flag every unused export. The ported components carry design choices from another repo.
  - Risks: the unverified `pi-tui` alias for a workspace package loaded from `.pi/extensions` (research) could produce two `pi-tui` instances. Each component also needs tests, by §IV.
- **Rabbit holes**: porting 32 components and their dependencies (`tokens`, `style`, `frame`); keybinding hints that come out empty when a component imports its own copy of `pi-coding-agent` (`docs/extensions.md` ~line 2654); keeping the ported code in step with the sibling repo.

### Option C — Do nothing until a bundled extension needs shared code

- **Sketch**: Keep `.pi/lib/` for project-local helpers. Create the workspace package when the first bundled extension in `extensions/` needs code that is shared, or needs a `pi-tui` component.
- **Appetite**: none now
- **Trade-offs**:
  - Wins: zero config churn. Fully consistent with §V.
  - Sacrifices: goes against the owner's stated direction. The package question comes back with the first bundled extension.
  - Risks: shipped code may import `.pi/lib/` in the meantime, which the Nix package and the README treat as dev-only.
- **Rabbit holes**: none now.

## Recommendation

Option A. It meets both goals in `problem.md`: one home for shared code, reachable from shipped and project-local extensions without copying. It moves the success metric "shared modules with more than one consumer" from 0 to 1 right away, using the existing `project-path` helper and its three importers. Because the package starts with code that is already used, it stays within constitution §V and passes `vp run knip`, which Option B cannot do. Option C is the fallback if the packing question (dependency type versus bundling) has no clean answer.

## Out of Scope (for the recommended option)

- Writing or porting `pi-tui` components before an extension needs them.
- Porting code from `~/Projects/ai`.
- Publishing the package to npm on its own.
- New extensions or behavior changes to existing extensions. Only their import paths change.
- Fixing the `.pi/skills/pi-extension-authoring/SKILL.md` statement about `.pi/tests/` and the Nix fileset.

## Assumptions to Validate

- `vp pack` can inline a private workspace package into `dist/cli.mjs`, either as a dev dependency or through `deps.alwaysBundle`, so the npm tarball does not reference it.
- pi's jiti loader resolves the workspace package from `.pi/extensions` through `node_modules`, and applies its `pi-tui` alias to it.
- `knip` treats the workspace package's exports as used when the root package imports them.
- Moving `project-path` helpers into the package does not change the behavior of `generated-guard`, `no-comments` and `speckit-status`, and their tests in `.pi/tests/` still pass.
- The Nix build, with the package path in the fileset and an updated `pnpmDeps` hash, builds and tests the CLI.
- The package name and directory (`lib/`) are acceptable to the owner.
