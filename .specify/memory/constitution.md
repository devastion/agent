# Agent Constitution

## Core Principles

Each principle opens with its MUST rules. SHOULD items are guidance: follow them unless the plan or
review records why not. Rationale and scope for each principle are in Notes.

### I. No Code Comments (NON-NEGOTIABLE)

Project-owned code and configuration (TypeScript, JavaScript, Nix, YAML, shell and any other
authored file under version control) MUST contain no comments in any form, including line,
block, JSDoc and inline comments and comment-syntax directives such as `// @ts-expect-error`,
`// oxlint-disable` or `/* istanbul ignore */`, so that intent is carried by names, types,
small functions and tests. The hashbang line and generated or tool-owned files (`dist/`,
`node_modules/`, lockfiles and Spec Kit-generated files under `.specify/` and `.pi/prompts/`)
are exempt. Spec Kit-generated files MUST be changed only through the Spec Kit CLI
(`specify`), never edited by hand; this constitution is the exception and is amended through
`/speckit.constitution`.

- SHOULD fix the underlying type or lint issue, or change the tool configuration in
  `vite.config.ts` or `tsconfig.json`, instead of suppressing it.
- SHOULD put context that does not fit in code into `README.md`, specs or commit messages.

### II. Thin Wrapper Over pi

New behavior MUST be added as an extension registered in `extensions/index.ts`, never by
patching or forking pi, with `cli.ts` kept as a thin launcher around
`@earendil-works/pi-coding-agent` (set environment, run pi's setup and call `main` with the
bundled extension factories) and every reliance on undocumented pi internals guarded by a
runtime check that fails loudly, as `cli.ts` does for `setupCli`.

### III. Strict TypeScript

Code MUST compile as ESM under the strict options in `tsconfig.json`, including
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `erasableSyntaxOnly`, use `node:`
imports, `.ts` import extensions and `import type` for type-only imports, and narrow values
from untyped boundaries (dynamic imports, environment, JSON) with type guards, not unchecked
casts.

### IV. Tested Behavior

Every extension and every change to `cli.ts` behavior MUST have tests under `tests/` using
`vite-plus/test`, and `vp run test` (build, then tests with coverage) MUST pass before the
change is merged.

### V. Simplicity

Changes MUST NOT add speculative options, abstractions, extension points or unjustified
dependencies, and `vp run knip` MUST report no unused files, exports or dependencies.

- SHOULD implement only what a current requirement needs.

### VI. Explicit Errors

A function that can fail MUST return a typed Result (a discriminated union that separates
success from failure) or throw an instance of a named error class that extends `Error`, never a
bare `Error`, string or other non-`Error` value for expected failures, so callers can tell
failures apart by type; and every `catch` block and `.catch` handler MUST rethrow, wrap the
error in a named error class, convert it to a failure Result or report it to the user.

## Notes

Notes explain the rationale for each principle. They add no requirements of their own.

- **I. No Code Comments**: comments drift from the code they describe. Banning them forces
  self-explanatory code and keeps explanations where they are versioned with the decision.
  Hand edits to Spec Kit-generated files are overwritten or conflict the next time the CLI
  regenerates them, so changes go through the CLI.
- **II. Thin Wrapper Over pi**: keeping pi upgradable is the main maintenance cost of this
  project.
- **III. Strict TypeScript**: the compiler is the main reviewer for a single-maintainer
  project.
- **IV. Tested Behavior**: tests document behavior now that comments cannot.
- **V. Simplicity**: less code means less to keep compatible with pi releases.
- **VI. Explicit Errors**: failures that are typed or named can be handled and tested;
  swallowed errors hide bugs and break pi sessions without a trace.

## Technology Constraints

- Runtime and tooling: Node.js 26 and pnpm 12, provided by `nix develop` or direnv.
- Toolchain: Vite+ (`vp`) for build, test, lint and format. Tests import from
  `vite-plus/test`.
- Dependencies MUST be managed through `vp`: `vp install`, `vp add` (`-D` for dev
  dependencies), `vp remove`, `vp update`, and `vp pm <command>` for forwarded package-manager
  commands. `vp` detects pnpm from `devEngines.packageManager` in `package.json` and `pnpm-lock.yaml`.
- Scripts MUST run through `vp`: `vp run <name>` for `package.json` scripts and
  `vite.config.ts` tasks, `vp <command>` for built-ins such as `vp check`, `vp test` and
  `vp pack`, `vpx <file>` for TypeScript or JavaScript files, and `vpx` or `vp dlx` for package
  binaries.
- Calling `pnpm`, `npm`, `npx`, `yarn`, `tsx` or `ts-node` directly is not allowed in docs,
  scripts, specs or agent instructions. The exception is the Nix build in `nix/package.nix`,
  which uses the pnpm hooks from nixpkgs.
- See https://viteplus.dev/guide/ or `node_modules/vite-plus/docs` for command reference.
- Distribution: the npm package `@devastion/agent` (`dist/cli.mjs`) and the Nix flake
  (package, overlay and Home Manager module).
- Generated output (`dist/`) and lockfiles MUST be regenerated, never edited by hand.

## Development Workflow

- Run `vp install` after pulling changes that touch `package.json` or the lockfile.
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

**Version**: 1.4.0 | **Ratified**: 2026-12-19 | **Last Amended**: 2026-12-20
