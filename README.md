# Agent

Personal coding agent CLI built on pi (`@earendil-works/pi-coding-agent`). It runs pi's interactive agent under the name `agent` with its own config directory (`~/.agent/agent`) and bundles extensions from `extensions/`.

## Install

With Nix:

```bash
nix run github:devastion/agent
```

Home Manager:

```nix
{
  imports = [ inputs.agent.homeManagerModules.default ];
  programs.agent.enable = true;
}
```

The flake also exports `packages.<system>.agent` and `overlays.default`. The Nix package puts `ripgrep` and `fd` on the agent's `PATH`.

## Extensions

Press `Esc` in the prompt to enter Vim NORMAL mode. Press `i` to return to INSERT, or press `Space Space` to choose a command.

Open the transcript with `/vim` or `gr`. Use `/` to search and `ga` to see the actions for the current cell. Use `y` to yank into a Vim register and `p` to put it into the prompt. Use the `+` register to copy to the system clipboard. Press `q` to close the reader.

Press `Space s` to stash the draft or `Space S` to choose a stashed draft. Clear or stash a draft before inserting content from a transcript action.

Add extensions to the `extensions` array in `extensions/index.ts`. They are passed to pi as inline extension factories.

### Subagents

Ask the agent to list subagent roles or to delegate work to a named role. For example, ask it to use `scout` to find where the CLI loads its configuration.

Save this example as `agents/scout.md` within your pi configuration directory. If you use `--agent-dir`, put `agents/` inside that directory.

```markdown
---
name: scout
description: Finds relevant code and reports file paths.
---

Find the files relevant to the task. Summarize your findings with file paths.
```

By default, the child can use `read`, `grep`, `find`, and `ls`. Set `tools` to a YAML list such as `[read, edit, write]` to select tools for a role. You can also include `bash`. An empty list disables all tools. Set `model` to a `provider/model-id` to select a different model. The child uses the pi profile's credentials and environment variables for authentication.

Put project roles in `.pi/agents/` in the workspace. Review those files before granting project trust. For a workspace with only role files, start the CLI with `--approve` or use saved project trust. A trusted project role takes precedence over a user role with the same name.

Each child uses a fresh conversation in the current workspace. The parent waits for the batch, which can run up to four read-only tasks at a time. If a batch includes a role with `edit`, `write`, or `bash`, its tasks run one at a time. Tool access does not provide filesystem isolation.

### Telemetry

The CLI can send metrics and traces for the main agent and its subagents. A trace shows how model calls, tools, and subagents fit within a run. The data includes model and tool names, outcomes, durations, token counts, and cost in USD. Pi uses the provider's billed cost when available and a catalog estimate otherwise. The export excludes prompts, responses, tool inputs and outputs, file paths, and raw errors.

Start an OpenTelemetry Collector with its OTLP HTTP receiver on port 4318. Set the destination when you start the agent.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 agent
```

For a remote collector, set the same variable to its HTTPS URL. If it requires authentication, set `OTEL_EXPORTER_OTLP_HEADERS` to the required headers. The exporter uses OTLP over HTTP with Protobuf. The standard per-signal endpoint and header variables can override the shared values.

Telemetry is off until you configure an endpoint. Set `OTEL_SDK_DISABLED=true` to turn it off when an endpoint is configured.

## Development

Requires Node.js 26 and pnpm 13 (pinned by `devEngines.packageManager`). `nix develop` (or direnv via `.envrc`) provides both.

```bash
vp install        # install dependencies (runs `vp config` via prepare)
vp run build      # bundle cli.ts to dist/cli.mjs
vp run test       # build, then run tests with coverage
vp run check      # format, lint and type check
vp run knip       # find unused files and dependencies
vp run dev        # rebuild on change
```

The CLI tests run the built `dist/cli.mjs`, so build before running `vp test` directly. The pre-commit hook runs `vp check --fix` on staged files.

### Project pi resources

Pi loads `.pi/` prompts, skills, extensions and MCP configuration only after you trust this repository. Review these project-controlled instructions and tools before granting trust. Project resources affect repository development; they are not automatically loaded by the shipped `agent` CLI.

- Extensions in `.pi/extensions/` are development-only. `generated-guard.ts` protects build output and lockfiles; `no-comments.ts` reports comments written in code and config; `nix-hash-reminder.ts` reminds you to update the Nix dependency hash after dependency changes; `ui-preview.ts` registers `/ui-preview`.
- Bundled CLI extensions belong in `extensions/` and are registered in `extensions/index.ts`.
- Prompts in `.pi/prompts/` include `/comments-audit`, `/nix-check`, `/pi-docs`, `/pi-upgrade-check`, `/release-prep`, `/review-diff`, `/new-extension`, `/new-ui`, and `/ui-check`.
- Skills under `.pi/skills/` load on demand. They cover extension authoring, shared library authoring, pi-tui authoring, prompt templates, agent CLI releases and Nix dependency hashes.
- `.pi/mcp.json` configures Context7's public HTTPS MCP endpoint for current documentation lookups. MCP configuration is project-controlled code: inspect it before trusting the project. Context7 may enforce usage quotas. No credential is stored in this repository. If Context7 is unavailable or over quota, use the installed pi documentation under `node_modules/@earendil-works/pi-coding-agent/docs/` and report that the live lookup was unavailable.

For shared non-UI functions, add modules under `lib/src/`, export them from `lib/src/index.ts`, and import them through `@devastion/lib`. The terminal UI uses the workspace package subpath `@devastion/lib/ui`:

- Put all shared terminal UI components and preview logic in `lib/src/ui/` and export them from `lib/src/ui/index.ts`.
- Add representative render states to `lib/src/ui/gallery.ts` and inspect them with `/ui-preview`.
- Test UI behavior using `lib/tests/ui/harness.ts` and `vite-plus/test`. Check terminal-cell widths and applicable ASCII, Unicode and Nerd Font glyph sets.
- Add shared non-UI tests under `lib/tests/`. Do not add package export paths beyond `.` and `./ui` in `lib/package.json`.

Prompt files must have a description and a kebab-case filename. Skills use a directory containing `SKILL.md`, with a `name` matching the directory. All custom terminal UI belongs to `lib/src/ui/`, not `.pi/extensions/`. Use `vp test run <path>` for focused tests; run `vp run build`, `vp run check`, `vp run test`, and `vp run knip` for the complete check. After a dependency change, update the `pnpmDeps` hash in `nix/package.nix`.
