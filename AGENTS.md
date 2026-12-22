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

Use Node.js 26 and the pnpm version pinned in `package.json` under `devEngines.packageManager`. The Nix development shell (`nix develop`) provides both and adds `node_modules/.bin` to `PATH`. If `vp` is missing on a fresh checkout, bootstrap it with `pnpm install --frozen-lockfile`. Use `vp run dev` for watch builds.

## Questions and approvals

Read the relevant code, tests, and documentation before asking the user. Ask when you need missing information, a choice that affects the result, or approval. Group related questions in one `ask_user` call when the tool is available in the interactive terminal.

Use `text` for free text, `single` for one choice, and `multiple` for one or more choices. Give each question a unique ID and a clear prompt. Give each choice an ID and label. Use `optional` for questions the user can skip and `allowCustom` when an answer outside the choices is valid. Use `recommendedOptionId` to suggest a choice. Only a submitted answer records the user's selection.

If `ask_user` returns `cancelled` or is not available and you still need an answer, ask in chat. Wait for explicit approval before taking any action that requires it.

## Subagents

Call `subagent` without `tasks` to list the available roles. Use `scout` to trace code, `reviewer` to look for regressions and missing tests, and `implementer` for scoped edits without shell access. Each child starts a fresh conversation in the workspace, so include the goal, relevant context, constraints, and expected result in its task.

By default, a batch can contain up to eight tasks and run up to four read-only tasks at a time. If any role in the batch can use `edit`, `write`, or `bash`, the batch runs one task at a time. Use `planner` for implementation planning, `architect` for package boundaries, `docs-reviewer` for documentation checks and `test-writer` for scoped test edits. Validate changes in the parent session. Treat truncated and deferred results as incomplete. Review project roles in `.agents/agents/` and legacy `.pi/agents/` before granting trust.

## Memory

Use `/memory <what-to-remember>` in the interactive terminal to draft a memory for review. The command writes the draft to its local database only when the user selects `Save memory`.

Use `/memory list`, `/memory search` and `/memory recall` to manage saved context. Project memories can be recalled automatically in trusted projects. Global and legacy entries require manual selection.

## Workflow tools

Use `tasks` for branch-specific progress. Run `/verify` and manual checkpoint commands in an idle, trusted interactive session. Use `/usage` and `/doctor` for diagnostics. Automatic checkpoints cover direct edit and write calls. Use `/checkpoint` to save files manually, `/checkpoints` to browse versions and `/restore` to preview and approve a single-file restoration.

## macOS sandbox

When enabled, the Agent sandbox applies to the parent session and its subagents. Start the CLI from the workspace that tools need to modify. The workspace and a private temporary directory are writable, subject to the configured path restrictions.

Set `network: true` only on a Bash tool call that needs network access. The request applies to that invocation and its descendants. Follow the configured policy for network requests, recognized destructive commands, and overwrites through the `write` tool. If the policy denies the operation or requires an approver who is unavailable, report the blocker. Keep known secret values masked in approval previews and tool output.

See the [macOS sandbox section in the README](README.md#macos-sandbox) for setup and policy options.

## Repository development

Review project resources in `.agents/` and any legacy roles in `.pi/agents/` before trusting them. Register bundled CLI extensions in `extensions/index.ts`. Use Context7 for current Pi documentation when available, then make sure that the APIs match the installed package and types. If Context7 is unavailable, state that and use the installed documentation.

Where code goes:

- Components that render with `pi-tui` go in `lib/src/ui/`, even when one extension uses them. Extensions register them, keep their state and call them. `extensions/editor/{adapter,live-cells,text}.ts` are exceptions, because their drawing depends on private pi state.
- Other code goes in `lib/src/` when two or more extensions need it, otherwise in its extension.
- Telemetry recording and export go in `telemetry/`. `extensions/telemetry/` only connects pi events to it.
- Imports point one way: `extensions/` → `telemetry/` → `lib/`. Extensions do not import each other. `extensions/index.ts` passes shared parts in.

Export shared code from `lib/src/index.ts` or `lib/src/ui/index.ts`, and import it from `@devastion/lib` or `@devastion/lib/ui`. Do not add package export paths or hand-edit generated files, build output, or lockfiles.

When adding a bundled extension option, keep the schema and factory in `extensions/index.ts`, `nix/extension-options.nix`, the wrapper JSON in `nix/package.nix` and `tests/extensions.test.ts` in sync. Check the copy rules in `vite.config.ts` for new runtime assets. After dependency changes, verify the `pnpmDeps` hash in `nix/package.nix` with `nix build .#agent.pnpmDeps --rebuild --no-link`, then run `nix build .#agent --no-link`. Without `--rebuild`, Nix can reuse a cached result and hide a stale hash.

After a pi upgrade, read its changelog and run `vp test run tests/vim tests/editor`. The adapter in `extensions/editor/adapter.ts` uses private pi-tui members that type checks do not cover.

Keep earlier messages unchanged when injecting context into a conversation, so the provider can reuse its prompt cache. `tests/prompt-cache.test.ts` checks this.

Use `vite-plus/test` for tests in the matching `tests/`, `lib/tests/`, or `telemetry/tests/` directory. Use `vp test run <path>` for focused tests. If the tests launch the CLI, run `vp run build` first. Use `localAgent()` from `tests/harness/agent-cli.ts` for an isolated profile and local model. Run `vp test run tests/sandbox` on macOS with ripgrep and fd installed to exercise native sandbox behavior.

On macOS with Nix, use the development shell so `node`, `rg` and `fd` are on `PATH` through their `/nix/store` directories. The sandbox can read those directories but may fail to resolve tools through profile symlinks under `/etc/profiles`.

For full validation, run `vp run validate`, which runs `check`, `knip` and `test`. The `test` task builds the CLI before running tests with coverage. The pre-push hook runs the same task.
