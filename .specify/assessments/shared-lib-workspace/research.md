# Idea Research: Shared `lib/` workspace for extensions

- **Slug**: shared-lib-workspace
- **Created**: 2026-12-20
- **Evidence confidence (overall)**: medium (repository constraints are well cited; demand signal is thin)

## Users & Demand

- The only user is the repository owner; the project is a personal CLI. — [source: `package.json:4` "Personal coding agent CLI built on pi"; `.specify/memory/constitution.md` Notes "single-maintainer project"] (confidence: high)
- Shared-helper demand exists today only on the project-local side: `.pi/lib/project-path.ts` is imported by 3 of 5 `.pi/extensions` files (`generated-guard.ts`, `no-comments.ts`, `speckit-status.ts`). — [source: `grep -rn "lib/" .pi/extensions`] (confidence: high)
- No bundled extension exists yet: `extensions/index.ts:3` exports an empty `extensions` array. — [source: `extensions/index.ts`] (confidence: high)
- No file in `extensions/`, `.pi/extensions/` or `cli.ts` imports `@earendil-works/pi-tui`, so demand for shared UI components is stated, not observed. — [source: repo grep at intake] (confidence: high)
- The owner expects to write `pi-tui`-based extensions here, modelled on the sibling repo (below). — ASSUMPTION (confidence: low)

## Prior Art

- **This repo, `.pi/lib/`**: a shared-helper directory for project-local extensions, documented in `README.md` ("Shared helpers live in `.pi/lib/`") and in `.pi/skills/pi-extension-authoring/SKILL.md` ("helpers shared by several `.pi/extensions` files. Pi does not load them as extensions"). It is in `tsconfig.json:26` and is dev-only, not part of the shipped CLI. — [source: files cited] (confidence: high)
- **Sibling repo `~/Projects/ai`** (owner's pi config) uses both patterns side by side:
  - a plain directory `apps/pi/lib/` (36 entries) with a `lib/ui/` subfolder of 32 `pi-tui` components (e.g. `table.ts`, `overlay.ts`, `toast.ts`, `tokens.ts`, `frame.ts`), imported from extensions by relative paths such as `'../lib/ui/toast.ts'` (13 imports) and `'../lib/ui/tokens.ts'` (7);
  - a pnpm workspace package `packages/shared` (`@devastion/shared`, `private: true`, `exports` pointing at raw `.ts` files, no dependencies, no `pi-tui`), consumed via `workspace:*` with imports like `'@devastion/shared/json'`.
  — [source: `~/Projects/ai/pnpm-workspace.yaml`, `packages/shared/package.json`, `apps/pi/package.json:14,18`, grep of `apps/pi/extensions`] (confidence: high)
  - In that repo, UI components stayed in the app's `lib/ui/` and only pure helpers moved to the workspace package. — [source: as above] (confidence: high). The reason for the split is not recorded in what was read. — [NEEDS CLARIFICATION]
- `~/Projects/ai/packages/shared/path.ts` (`isPathWithin`) overlaps in purpose with this repo's `.pi/lib/project-path.ts` (`projectPath`). — [source: both files] (confidence: medium; similar purpose, different signatures)
- **pi upstream**: multi-file extensions use a directory with `index.ts` plus local modules (e.g. `examples/extensions/plan-mode/utils.ts`); extensions with npm deps use a `package.json` next to them. — [source: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` "Directory with index.ts", "Package with dependencies"; `examples/extensions/plan-mode/`] (confidence: high)
- No prior spec or decision in `.specify/` covers shared libraries. — [source: `.specify/` listing; no `specs/` directory] (confidence: high)

## Market & Context

- Today the owner puts shared code in `.pi/lib/` with relative imports. That covers project-local extensions only. — [source: `README.md`, `.pi/lib/project-path.ts`] (confidence: high)
- Cost of doing nothing right now is near zero: one shared helper, and no bundled extensions to share with. — [source: `extensions/index.ts`; `.pi/lib/` has one file] (confidence: medium)
- Cost later: once bundled extensions in `extensions/` need the same helpers or UI as `.pi/extensions`, code would be duplicated, or `.pi/lib` would be imported from shipped code. — ASSUMPTION (confidence: low)

## Data & Constraints

- **Constitution V (Simplicity)**: "Changes MUST NOT add speculative options, abstractions, extension points or unjustified dependencies, and `vp run knip` MUST report no unused files, exports or dependencies." An empty or ahead-of-need package conflicts with this. — [source: `.specify/memory/constitution.md` §V] (confidence: high)
- **Constitution II**: new CLI behavior goes in `extensions/index.ts`. A shared package is a support module, not new behavior. — [source: constitution §II] (confidence: high)
- **Constitution IV**: every extension needs tests under `tests/`. Coverage is collected only for `extensions/**` and `.pi/extensions/**`, so package code would not be in coverage unless `vite.config.ts:25` changes. — [source: constitution §IV; `vite.config.ts:22-26`] (confidence: high)
- **Config touch points** a workspace package would hit:
  - `pnpm-workspace.yaml` (no `packages:` key today; the file must gain one);
  - `package.json` dependencies (`@devastion/agent` must depend on the package, as the owner directed);
  - `tsconfig.json:23-31` `include` (no package path);
  - `nix/package.nix:21-32` source fileset (no package path; without it the Nix build cannot resolve the package);
  - `knip.config.ts:4` entries and workspace handling;
  - `vite.config.ts` coverage include.

  A workspace dependency changes `pnpm-lock.yaml`, which requires a new `pnpmDeps` hash in `nix/package.nix:39`. — [source: files cited; `.pi/skills/nix-package-hash`] (confidence: high for files; high that the lockfile changes, since a new workspace importer is added)
- **Shipping boundary**: `package.json:18-20` publishes only `dist`. `vp pack` bundles from `cli.ts` (`vite.config.ts:30`), so package code imported by bundled extensions would be inlined into `dist/cli.mjs`. Code used only by `.pi/extensions` is never shipped. — [source: files cited] (confidence: medium; inlining is inferred from bundler behavior, not tested)
- **`pi-tui` instance identity**: pi's jiti loader aliases `@earendil-works/pi-tui` to pi's own copy for loaded extensions (`pi-coding-agent/dist/core/extensions/loader.js:56,68`; docs: "Pi maps these imports to its own copies, so extensions share Pi's classes and registries"). Bundled extensions run in the same process as the external `@earendil-works/pi-coding-agent` (`dist/cli.mjs` keeps it as a dynamic external import). Whether a package reached through a workspace symlink gets the same aliased `pi-tui` when loaded from `.pi/extensions` is not verified. — [source: files cited] (confidence: low for the workspace-package case)
- **Keybinding hints**: docs warn that a separately resolved copy of `pi-coding-agent` formats `app.*` key hints as empty, so shared UI should use the render context's `keyHint()` rather than importing it. — [source: `docs/extensions.md` ~line 2654] (confidence: high)
- Toolchain rule: workspace commands go through `vp` (`vp install`, `vp add`), not `pnpm` directly. — [source: constitution "Technology Constraints"] (confidence: high)

## Evidence Against the Idea

- No current consumer for shared UI: zero `pi-tui` imports and zero bundled extensions. Building it now is the speculative abstraction that constitution §V forbids, and an unused package would fail `vp run knip`. — [source: constitution §V; `extensions/index.ts`; repo grep]
- The existing need, one helper shared by three project-local extensions, is already met by `.pi/lib/`, which is documented and tested. — [source: `README.md`; `.pi/lib/project-path.ts`]
- A workspace package adds lockfile churn, a Nix hash update and more config surface (tsconfig, nix fileset, knip, coverage, workspace file) for a single-maintainer project whose stated main cost is staying compatible with pi. — [source: constitution Notes II and V; `nix/package.nix`]
- A shared package used by both dev-only `.pi/extensions` and shipped `extensions/` blurs the boundary the repo keeps today: `.pi/` is excluded from the shipped package's tests, and `README.md` says the Nix package tests "just the distributed CLI". — [source: `README.md` "Project pi resources"]
- In the sibling repo the UI components did not go into the workspace package, which weakly suggests shared `pi-tui` UI was simpler kept app-local. — [source: `~/Projects/ai/packages/shared` has no `pi-tui`] (confidence: low; the reason is unknown)

## Gaps & Open Questions

- [NEEDS CLARIFICATION: Which concrete bundled extensions are planned that would use shared `pi-tui` components, and when?]
- [NEEDS CLARIFICATION: Should `.pi/lib/project-path.ts` move into the package, letting shipped code import a helper that is currently dev-only?]
- [NEEDS CLARIFICATION: Is any `~/Projects/ai/apps/pi/lib/ui` code intended to be ported here? If so, which components?]
- [NEEDS CLARIFICATION: Does jiti's `pi-tui` alias apply to modules reached through a workspace package symlink from `.pi/extensions`? Not verified.]
- Doc inconsistency noticed: `.pi/skills/pi-extension-authoring/SKILL.md` says the Nix package excludes `.pi/tests/`, but `nix/package.nix:22` includes all of `../.pi`. — [source: files cited] (outside this idea's scope)

## Sources

- Local repository files cited inline (`package.json`, `tsconfig.json`, `vite.config.ts`, `knip.config.ts`, `nix/package.nix`, `extensions/index.ts`, `cli.ts`, `.pi/lib/project-path.ts`, `.pi/extensions/*`, `README.md`, `.specify/memory/constitution.md`) (policy: local read)
- Installed pi 1.10.0 docs and source: `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`, `docs/sdk.md`, `dist/core/extensions/loader.js`, `examples/extensions/` (policy: local read)
- Sibling repository `~/Projects/ai` (`pnpm-workspace.yaml`, `packages/shared/`, `apps/pi/lib/`, `apps/pi/package.json`, `apps/pi/extensions/`) (policy: local read)
- No web URLs were fetched.
