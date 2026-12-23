<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs from `vite-plus/test`, for example `import { describe, expect, it } from 'vite-plus/test'`, not from `vitest`. A single `vite-plus` install provides them.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

## Workspace setup

Use Node.js 26 and the pnpm version pinned in `package.json` under `devEngines.packageManager`. The Nix development shell (`nix develop`) provides both and adds `node_modules/.bin` to `PATH`. If `vp` is missing on a fresh checkout, bootstrap it with `pnpm --pm-on-fail=download install --frozen-lockfile`. Use `vp run dev` for watch builds.

## Working in this repository

- Read the relevant code, tests and docs before you ask the user. Group related questions in one `ask_user` call when the tool is available. `/discuss` asks one at a time.
- Wait for explicit approval before any action that requires it. If the sandbox or its policy blocks an operation, report the blocker instead of working around it.
- Use the `tasks` tool to track progress on multi-step work.
- Call `subagent` without `tasks` to list the roles. A child starts with no conversation history, so give it the goal, context, constraints and expected result. For large-change reviews, run a successful `git diff HEAD` in the trusted workspace and set `includeLastDiff: true` on a read-only `reviewer` subagent task. Untracked files are not included; give the reviewer their paths separately. Validate changes yourself, and treat truncated or deferred results as incomplete.
- Review project resources in `.agents/` and legacy roles in `.pi/agents/` before trusting them. `.agents/skills/` has the details for each area below.
- Use Context7 for current Pi documentation when available, then check that the APIs match the installed types.

## Where code goes

- Components that render with `pi-tui` go in `lib/src/ui/`, even when one extension uses them. Extensions register them, keep their state and call them. `extensions/editor/{adapter,live-cells,text}.ts` are exceptions, because their drawing depends on private pi state.
- Other code goes in `lib/src/` when two or more extensions need it, otherwise in its extension.
- Telemetry recording and export go in `telemetry/`. `extensions/telemetry/` only connects pi events to it.
- Imports point one way: `extensions/` → `telemetry/` → `lib/`. Extensions do not import each other. `extensions/index.ts` registers them and passes shared parts in.
- Import shared code from `@devastion/lib` or `@devastion/lib/ui`. Do not add package export paths.
- Tests go in the matching `tests/`, `lib/tests/` or `telemetry/tests/` directory.

## Traps

- Do not hand-edit generated files, build output or lockfiles.
- Run `vp run build` before tests that launch the CLI.
- Add a bundled option to the schema in `extensions/config.ts` and use it in `extensions/index.ts`. Then run `vp test run tests/options.test.ts -u` to update `nix/extension-options.json` and the README table. Edit `nix/extension-options.nix` and `nix/package.nix` only for a Nix-specific type or name.
- A new runtime asset needs a copy rule in `vite.config.ts`.
- After a dependency change, refresh `pnpmDeps` as the `nix-packaging` skill describes. Nix can hide a stale hash.
- After a pi upgrade, follow the `pi-upgrade` skill. Type checks do not cover the private pi-tui members in `extensions/editor/adapter.ts`.
- When you add context to a conversation, leave earlier messages unchanged. `tests/prompt-cache.test.ts` checks this.

Run `vp run focus <path>` for focused tests that launch the CLI; it builds first and skips coverage. Run `vp test run <path>` for focused tests that do not need `dist/`. Run `vp run validate` for everything the pre-push hook runs: `check`, `knip` and `test` with a fresh build and coverage.
