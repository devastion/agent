# Agent contributor guide

Agent is a personal coding agent CLI built on pi (`@earendil-works/pi-coding-agent`). It ships bundled extensions, skills, prompts and subagent roles, plus an optional macOS Seatbelt sandbox.

## Toolchain

- Node 26.x (`engines`) and pnpm 12.30.1 (`devEngines`, enforced with `onFail: error`). `nix develop` provides both.
- Vite Plus (`vp`) runs formatting, linting with type checks, tests, packing and tasks. Tasks are defined in `vite.config.ts` under `run.tasks`.
- `pnpm install` runs `prepare` (`vp config`), which points Git at `.vite-hooks/`.

## Commands

| Command                                | Does                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------- |
| `vp run build`                         | `vp pack` into `dist/` (CLI, sandbox worker, copied resources)             |
| `vp run check`                         | Format and lint check, then verify `nix/extension-options.json` is current |
| `vp run knip`                          | Unused files, exports and dependencies                                     |
| `vp run test`                          | Build, then all tests with V8 coverage                                     |
| `vp run focus`                         | Build, then all tests without coverage                                     |
| `vp run unit`                          | Tests except `**/*.integration.test.ts`, without a build                   |
| `vp run validate`                      | `check`, `knip` and `test`                                                 |
| `vp test run <path>`                   | One test file or directory                                                 |
| `pnpm run update:options`              | Regenerate `nix/extension-options.json` from `extensions/config.ts`        |
| `node dist/cli.mjs --help`             | Run the built CLI                                                          |
| `nix build .#agent`, `nix flake check` | Nix package and checks                                                     |

Local hooks: `pre-commit` runs `vp staged` (`vp check --fix`, and `nixfmt` for `*.nix`), `pre-push` runs `vp run validate`, and `post-merge` warns when `pnpm-lock.yaml` changed.

## Repository map

- `cli.ts`: entry point. Reads configuration, creates the sandbox and starts pi.
- `extensions/`: bundled extensions, one directory or file per feature. `register-extensions.ts` decides which load, with which options, in parent and child sessions. `config.ts` holds the options schema.
- `extensions/sandbox/`: policy, Seatbelt profile, approvals, runtime and the separate worker entry (`worker/main.ts`).
- `lib/` (`@devastion/lib`): shared helpers exported by subpath (`files`, `permissions`, `sessions`, `ui`, and others). `lib/tests/` holds its tests.
- `telemetry/` (`@devastion/telemetry`): OpenTelemetry recorder used by extensions.
- `skills/`, `prompts/`, `agents/`: product resources shipped to users as bundled skills, prompt templates and subagent roles. They are not contributor guidance.
- `.agents/skills/`: contributor skills for working on this repository (see below).
- `nix/`: package, unwrapped build, pnpm executable, Home Manager module and option mapping.
- `tests/`: tests for `extensions/`. Integration tests end in `.integration.test.ts`.

## Conventions

- TypeScript is strict ESM with `.ts` import extensions, `import type` and `node:` built-ins. Lint forbids `T[]` (use `Array<T>`) and returning a value from a Promise executor.
- Shared code goes in `lib/` and is imported through `@devastion/lib/<subpath>`, never by relative path from `extensions/`.
- Mask user-visible text that may contain secrets with `sessionSecretMask(pi.events).mask` or the sandbox redactor, then `sanitizeTerminalText` before display.
- Interactive commands that change files require an idle, trusted TUI session (`isTrustedWorkspace`, `ctx.isIdle()`). Keep that guard on new commands.
- Tests import from `vite-plus/test`. Integration tests skip on unsupported platforms with `describe.skipIf`, and worker tests require `vp run build` first.

## Traps

- **Initialization order in `cli.ts`.** `PI_PACKAGE_DIR` must be set before pi is imported. `setupCli()` runs before configuration is read. `PI_OFFLINE` and `TMPDIR` are set only after the sandbox exists and before `main()`. Do not move imports of pi above these lines.
- **Child registration.** Children load no extensions from disk. Anything that must also act inside subagents, memory or goal children goes in `childExtensions` in `register-extensions.ts`.
- **`.agents/` is protected.** With repository protection on, the sandbox makes `.agents`, `.pi`, `.git/hooks` and Git config read-only. Edit `.agents/skills/` with the sandbox off. Keep `.agents` and `.agents/skills` real directories, because the project skill installer rejects symlinks there.
- **Generated Nix options.** Never edit `nix/extension-options.json` by hand. Change `extensions/config.ts` and run `pnpm run update:options`.
- **Lockfile changes** invalidate the `pnpmDeps` hash in `nix/unwrapped.nix`.
- **Operation lists** for sandbox file tools exist in several files that must agree (see `sandbox-mutations`).

## Contributor skills

Load the matching skill before changing these areas:

- [`sandbox-mutations`](.agents/skills/sandbox-mutations/SKILL.md): sandbox file tools, overwrite approvals, checkpoint restore.
- [`child-sessions`](.agents/skills/child-sessions/SKILL.md): subagent roles, child tools, preview workspaces, background writers.
- [`extension-options`](.agents/skills/extension-options/SKILL.md): extension settings through `AGENT_BUNDLED_EXTENSIONS`, Nix and Home Manager.
- [`agent-packaging`](.agents/skills/agent-packaging/SKILL.md): npm and Nix builds, pi and pnpm upgrades, shipped resources.
