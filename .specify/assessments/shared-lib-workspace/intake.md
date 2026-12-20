# Idea Intake: Shared `lib/` workspace for extensions

- **Slug**: shared-lib-workspace
- **Created**: 2026-12-20
- **Source**: pasted text (relates to repo `/Users/devastion/github/agent`)
- **Type**: improvement

## Idea (as captured)

> Create `<root>/lib/` workspace that contain shared logic such as ui (`pi-tui`) components and helper functions that will be shared through the extensions.

Owner direction (follow-up): the shared code is a **pnpm workspace package**, and `@devastion/agent` will depend on it.

Repository context observed at intake (read-only, not evaluated):

- No `lib/` directory exists at the repo root today. A `.pi/lib/project-path.ts` helper already exists and is imported by `.pi/extensions/*.ts`.
- `pnpm-workspace.yaml` has no `packages:` entry, so the repo is currently a single package (`@devastion/agent`).
- `@earendil-works/pi-tui` `1.10.0` is already a dependency in `package.json`.
- Extensions live in `extensions/` (bundled; currently only `extensions/index.ts`) and `.pi/extensions/` (project-local).
- No file under `extensions/`, `.pi/extensions/` or `cli.ts` currently imports `pi-tui`.

## Restated

Add a pnpm workspace package holding shared code, such as `pi-tui` UI components and helper functions, that `@devastion/agent` and its extensions reuse.

## Origin & Context

- **Raised by**: repository owner (devastion), via `/speckit.assess.intake`
- **Trigger**: [NEEDS CLARIFICATION: is there existing duplication between extensions, or is this ahead of planned extensions?]

## First-Glance Unknowns

- [NEEDS CLARIFICATION: Which concrete UI components and helpers are expected first? None of the current extensions use `pi-tui` yet.]
- [NEEDS CLARIFICATION: Should `.pi/lib/project-path.ts` move into the package?]
- [NEEDS CLARIFICATION: Is the package internal only, or published with `@devastion/agent`?]
- [NEEDS CLARIFICATION: How does it interact with the build (`dist/cli.mjs`), the Nix package source fileset in `nix/package.nix`, and knip config?]
