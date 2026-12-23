# Agent

Personal coding agent CLI built on pi (`@earendil-works/pi-coding-agent`). It runs pi's interactive agent under the name `agent` with its own config directory (`~/.agents/agent`) and bundles extensions from `extensions/`.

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

The flake also exports `packages.<system>.agent` and `overlays.default`. The Nix package puts `git`, `ripgrep`, and `fd` on the agent's `PATH`.

### Configure the Agent profile in Home Manager

`programs.agent.configDir` defaults to `~/.agents/agent`. Setting a custom directory also exports `AGENT_CODING_AGENT_DIR` in your session.

```nix
programs.agent = {
  enable = true;
  configDir = "${config.xdg.configHome}/agent";
  settings.theme = "dark";
  mutableSettings = true;
  keybindings."tui.editor.cursorUp" = [ "up" "ctrl+p" ];
  models.providers.ollama = {
    baseUrl = "http://localhost:11434/v1";
    api = "openai-completions";
    models = [ { id = "llama3.1:8b"; } ];
  };
  context = ./AGENTS.md;
  appendSystem = "Run the project's checks after editing code.";
  extraPackages = [ pkgs.bun ];
};
```

Home Manager writes `settings.json`, `keybindings.json`, and `models.json` in the profile directory. Both `context` and `appendSystem` accept inline text or a file path and install as `AGENTS.md` and `APPEND_SYSTEM.md`. Set `package = null` to manage the profile for a separately installed Agent. With a managed package, `extraPackages` adds tools to Agent’s `PATH`.

Settings are read-only by default. With `mutableSettings = true`, activation merges declared values into a writable file and preserves settings added in Agent. Declared packages replace matching entries by source and a declared `enabledModels` list replaces the whole list. This mode uses Home Manager’s `pi-coding-agent.mutableSettings` merge filter. Reference environment variables for provider credentials because Nix stores declared configuration in the store.

### Configure bundled extensions in Nix

Use `override` on the flake package or on `pkgs.agent` if you use the overlay.

```nix
inputs.agent.packages.${pkgs.stdenv.hostPlatform.system}.agent.override {
  extensions = {
    editor.neovimPackage = pkgs.neovim;
    subagents = {
      rolesDir = ./roles;
      taskLimit = 6;
      parallelLimit = 2;
    };
    telemetry = {
      serviceName = "my-agent";
      otlp = {
        endpoint = "http://localhost:4318";
        protocol = "http/protobuf";
        timeoutMs = 1000;
        traces.endpoint = "http://localhost:4318/v1/traces";
      };
    };
  };
}
```

In Home Manager, use the same options under `programs.agent.extensions`.

```nix
{ pkgs, ... }:
{
  imports = [ inputs.agent.homeManagerModules.default ];
  programs.agent = {
    enable = true;
    extensions = {
      editor.neovimPackage = pkgs.neovim;
      subagents.rolesDir = ./roles;
      telemetry.enable = false;
    };
  };
}
```

If you set a custom `programs.agent.package` and change any extension option from its default, the package must accept `override { extensions = …; }`.

With a direct Node installation, set `AGENT_BUNDLED_EXTENSIONS` to a JSON object such as `{"memory":{"autoRecall":false},"checkpoints":{"retention":10}}`. The Nix wrapper supplies this object from its options. An unknown or misspelled option stops the CLI at startup with an error that names it.

<!-- options:start -->

| Option under `extensions`     | Default    | Behavior                                                                                                                          |
| ----------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `checkpoints.enable`          | `true`     | Enable checkpoint creation and recovery.                                                                                          |
| `checkpoints.automatic`       | `true`     | Capture files before direct edits and writes.                                                                                     |
| `checkpoints.retention`       | `20`       | Number of automatic file snapshots to retain per workspace. The first snapshot of each file stays for a day.                      |
| `code.enable`                 | `true`     | Register the `code` tool and add new errors to edit results.                                                                      |
| `doctor.enable`               | `true`     | Enable interactive diagnostics.                                                                                                   |
| `editor.enable`               | `true`     | Load the Vim prompt and transcript editor.                                                                                        |
| `editor.neovimExecutable`     | `null`     | Absolute path to `nvim`. The default is `nvim` from `PATH`. In Nix, set `editor.neovimPackage` instead.                           |
| `followup.enable`             | `true`     | Enable the `/followup` command.                                                                                                   |
| `goal.enable`                 | `true`     | Enable the `/goal` command.                                                                                                       |
| `goal.rounds`                 | `5`        | Stop a goal after this many checks.                                                                                               |
| `goal.minutes`                | `60`       | Stop a goal after this many minutes of work.                                                                                      |
| `goal.costLimit`              | `10`       | Stop a goal when it has cost this much in USD, or `null` for no limit.                                                            |
| `guard.enable`                | `true`     | Ask before destructive commands and private file access when the sandbox is off.                                                  |
| `header.enable`               | `true`     | Show the custom startup header.                                                                                                   |
| `interviewer.enable`          | `true`     | Register the `ask_user` tool.                                                                                                     |
| `jobs.enable`                 | `true`     | Enable the background jobs tool and panel.                                                                                        |
| `memory.enable`               | `true`     | Register the `/memory` command.                                                                                                   |
| `memory.autoRecall`           | `true`     | Recall matching project memories in trusted workspaces.                                                                           |
| `memory.maxRecallTokens`      | `1500`     | Estimated token budget for memories added per prompt.                                                                             |
| `memory.databasePath`         | `null`     | Set an absolute runtime path for the SQLite memory database.                                                                      |
| `prompts.enable`              | `true`     | Load bundled prompt templates.                                                                                                    |
| `router.enable`               | `true`     | Offer the `agent/auto` model when `plan` and `build` are set.                                                                     |
| `router.plan`                 | `null`     | Model that explores, plans and makes the first edit, as `provider/model`.                                                         |
| `router.build`                | `null`     | Model that continues after the first edit, as `provider/model`. Summaries and subagents without a model use it too.               |
| `skills.enable`               | `true`     | Register the `/skill` installer.                                                                                                  |
| `skills.groups`               | `[]`       | Load [bundled skill groups](#bundled-skills).                                                                                     |
| `skills.include`              | `[]`       | Load additional bundled skills by name.                                                                                           |
| `skills.exclude`              | `[]`       | Remove named skills from the bundled selection.                                                                                   |
| `statusline.enable`           | `true`     | Show the custom status line.                                                                                                      |
| `subagents.enable`            | `true`     | Register the `subagent` tool.                                                                                                     |
| `subagents.rolesDir`          | `null`     | Use Markdown roles from this directory in place of the shipped roles.                                                             |
| `subagents.taskLimit`         | `8`        | Limit the number of tasks per batch, and of background writers that work or wait for review.                                      |
| `subagents.parallelLimit`     | `4`        | Limit how many read-only tasks or background writers run at once. A batch of tasks with a role that can write runs one at a time. |
| `subagents.routing.enable`    | `false`    | Enable deterministic automatic routing.                                                                                           |
| `subagents.routing.trace`     | `scout`    | Role for exact symbol-investigation requests, or `null` to disable.                                                               |
| `subagents.routing.review`    | `reviewer` | Role for exact file-review requests, or `null` to disable.                                                                        |
| `subagents.routing.timeoutMs` | `60000`    | Cancel automatic children after this many milliseconds (1,000–300,000).                                                           |
| `tasks.enable`                | `true`     | Enable the tasks tool and panel.                                                                                                  |
| `telemetry.enable`            | `true`     | Load the telemetry extension. Export requires an endpoint.                                                                        |
| `usage.enable`                | `true`     | Enable local cost and usage reporting.                                                                                            |
| `usage.costLimit`             | `null`     | Stop a run when the session cost in USD reaches this limit. Agent warns at 80%.                                                   |
| `verify.enable`               | `true`     | Discover and run project checks.                                                                                                  |
| `verify.beforeFinish`         | `[]`       | Checks to run when a run edited files: `build`, `check`, `lint`, `typecheck`, `test` or `knip`.                                   |

<!-- options:end -->

These options exist only in Nix:

| Option under `extensions`                                       | Default | Behavior                                                                                                                   |
| --------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| `editor.neovimPackage`                                          | `null`  | Use `bin/nvim` from the selected package.                                                                                  |
| `telemetry.serviceName`                                         | `null`  | Set a default for `OTEL_SERVICE_NAME`.                                                                                     |
| `telemetry.otlp.{endpoint,protocol,timeoutMs}`                  | `null`  | Set defaults for the `OTEL_EXPORTER_OTLP_{ENDPOINT,PROTOCOL,TIMEOUT}` environment variables.                               |
| `telemetry.otlp.{traces,metrics}.{endpoint,protocol,timeoutMs}` | `null`  | Set defaults for the corresponding `OTEL_EXPORTER_OTLP_TRACES_*` and `OTEL_EXPORTER_OTLP_METRICS_*` environment variables. |

OTLP timeouts default to 2,000 ms and are capped at 5,000 ms. Nix accepts 1–5,000 ms.

The custom header and status line are enabled in interactive sessions. Set `extensions.header.enable` or `extensions.statusline.enable` to `false` in your Nix configuration to restore the corresponding Pi display.

Icons use Nerd Font glyphs by default. If they look broken in your terminal font, set `PI_GLYPHS=unicode` or `PI_GLYPHS=ascii` when you start the agent.

Set an environment variable when you start the agent to override its Nix default. Per-signal variables take precedence over shared variables. Supply authentication headers through the runtime environment to keep them out of the Nix store.

### macOS sandbox

In your `nix-config` Home Manager configuration, enable the sandbox for your
macOS host. The module leaves it disabled by default and rejects enablement on
Linux.

**Without the sandbox, nothing restricts tools.** This is always the case on
Linux and the default on macOS. Commands and edits run with your full user
permissions, without network limits or masking of configured secrets. `/doctor`
shows which mode is active.

In that mode Agent asks before it runs a recognized destructive command, such as
recursive `rm` or `git reset --hard`, and before a file tool opens a private
path, such as `.env` or `~/.ssh`. Subagents ask through the parent session.
Without an interactive approver, for example with `-p`, Agent refuses these
calls. **This is not a security boundary.** It matches patterns to catch
mistakes, and a command can still read a private file or delete work in another
way. Set `extensions.guard.enable = false` to turn it off.

```nix
{
  imports = [ inputs.agent.homeManagerModules.default ];
  programs.agent = {
    enable = true;
    sandbox = {
      enable = true;
      deniedPaths = [ "/Users/me/projects/example/private" ];
      redactEnvironmentVariables = [ "INTERNAL_SERVICE_VALUE" ];
      redactionFile = "/Users/me/.config/agent/redact.json";
    };
  };
}
```

The example paths are optional. If you set `redactionFile`, create a private
JSON file that contains an array of strings to mask. Use absolute paths for
`redactionFile`, `extraReadPaths`, and `deniedPaths`. The build rejects
relative paths. The Nix store contains
the policy, variable names, and the path to the redaction file. Agent reads
the secret values at startup.

| Option under `programs.agent.sandbox` | Default | Behavior                                                                                                                                            |
| ------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enable`                              | `false` | Enable Seatbelt for the main session and its subagents on macOS.                                                                                    |
| `allowModeSwitch`                     | `false` | Allow `/sandbox on` and `/sandbox off` to request a mode for the next launch.                                                                       |
| `network`                             | `"ask"` | Require approval when a Bash tool call sets `network: true`. Use `"deny"` to reject these calls or `"allow"` to grant the request without a prompt. |
| `destructiveCommands`                 | `"ask"` | Require approval for recognized destructive commands and overwrites through `write`. Also accepts `"deny"` or `"allow"`.                            |
| `extraReadPaths`                      | `[]`    | Add read-only paths for tools and their dependencies.                                                                                               |
| `deniedPaths`                         | `[]`    | Add paths to the built-in rules that protect credential files.                                                                                      |
| `protectRepository`                   | `true`  | Keep Git config, Git hooks, `.agents` and `.pi` in the workspace read-only.                                                                         |
| `allowedEnvironmentVariables`         | `[]`    | Add variables to the environment passed to tools. Credential exclusions take precedence.                                                            |
| `redactEnvironmentVariables`          | `[]`    | Mask these variables’ values and exclude them from tool environments.                                                                               |
| `redactionFile`                       | `null`  | Read extra strings to mask from a private file at startup.                                                                                          |

Start Agent from the directory that tools need to modify. The workspace and a
private temporary directory are writable. System tools, packaged dependencies
and tools from a Nix user profile in `/etc/profiles/per-user` are readable, as
are the paths listed in `extraReadPaths`.
The sandbox also applies to interactive `!` and `!!` commands.

If the workspace is inside a folder whose name marks credentials, such as
`sops` or `credentials`, Agent exits at startup and names the folder.

The Agent profile is private, except for its `skills` directory. Skills in the
profile and in `~/.agents/skills` are readable.

Sandboxed Git can read `~/.gitconfig` and the `config`, `ignore` and
`attributes` files in `~/.config/git`. Add files that your Git config includes
from elsewhere to `extraReadPaths`. Git needs its data inside the workspace, so
Agent warns at startup when you launch it from a repository subdirectory or a
linked worktree.

Programs outside the sandbox load the workspace's Git config, Git hooks,
`.agents` and `.pi`, so sandboxed tools cannot change them. Committing,
branching and stashing work. `git init` and `git config` fail, and Git reports
an error when `git push -u` or a branch checkout tries to save upstream
tracking. The same rules cover the Git data of submodules and linked worktrees,
so `git worktree add` and `git submodule add` fail too. If `core.hooksPath`
points to a directory in the workspace when Agent starts, that directory is
also read-only. Set `protectRepository = false` to allow these writes. Other
repositories nested in the workspace are not covered.

When you overwrite an existing file, Agent writes a temporary file in the
same directory and then replaces the original. The directory must be writable.
Agent follows symbolic links and refuses to replace files with multiple hard
links. It preserves ownership and regular permission bits. Extended attributes
and custom access control lists do not transfer to the new file.

Network access applies only to the Bash tool invocation that requests it and
its descendants. These commands cannot call `setsid`, so cleanup stops
ordinary daemons and background processes when the call ends. A program that
moves to its own process group or detaches through `posix_spawn` can still
outlive the call.
Interactive shell shortcuts have no network request flag.
A recursive search can report a permission error when it reaches a protected path.
If there is no interactive approver, Agent denies operations that require
approval. The destructive command check is a convenience that catches common
mistakes: recursive `rm`, `find` commands that delete, and Git commands that
discard work or overwrite a remote branch. It parses the command as Bash, so
quoted text such as a commit message does not trigger it, and a command that is
not valid Bash does. A script, another program or a `>` redirect can still change
or delete workspace files without a prompt. Seatbelt enforces filesystem
and network access directly.

Agent disables external extensions, MCP, and automatic package downloads in
sandbox mode. This also turns off Pi's built-in code mode and tool search. Pi still connects to the configured model provider. Agent masks
known secret strings in tool results, full output files, and text sent to the
model. Masking matches exact strings. Variables with names such as `*_TOKEN` or
`AWS_*` are detected automatically when their value has at least 8 characters.
`AWS_PROFILE`, `AWS_REGION`, their `AWS_DEFAULT_*` forms and `SSH_TTY` are not
treated as secrets. List shorter secrets in `redactEnvironmentVariables` or
`redactionFile`. If the policy cannot load or Seatbelt
cannot start, Agent exits before running tools. macOS deprecates
[`sandbox-exec`](https://keith.github.io/xcode-man-pages/sandbox-exec.1.html).
Run the native integration tests outside the Nix builder with
`vp test run tests/sandbox/macos-` after building the CLI.

### Session approvals and sandbox management

`/yolo` controls approval prompts only. It never turns Seatbelt isolation off
and never overrides an explicit `deny` policy. Enabling YOLO requires an
interactive confirmation and applies for the current session, including its
subagents. It automatically approves recognized destructive commands and
existing-file overwrites. Network access, checkpoint restoration and private
file approvals still use their normal policy. `/yolo off` restores confirmation
prompts; a new, resumed, forked or reloaded session starts with YOLO off. The
footer shows `YOLO ON` while it is active.

`/sandbox status`, `/sandbox list`, `/sandbox diff` and `/sandbox help` inspect
the active isolation and policy. `/sandbox add`, `/sandbox remove` and
`/sandbox reset` manage user-added policy entries. These commands require an
idle, explicitly trusted interactive session and apply changes only after a
full process restart. User overrides are stored in
`~/.agents/agent/sandbox-overrides.json` (or the configured Agent profile),
separately from the immutable Nix-generated policy. Entries can add read-only
paths, denied paths, allowed environment variable names and names to redact.
User entries cannot remove base restrictions or change approval decisions. If
Agent exits while saving overrides, it can leave
`.sandbox-overrides.lock` in the profile. Confirm no Agent process is
running before removing a stale lock and retrying the command.

Sandbox mode switching is disabled unless the Home Manager configuration opts
in explicitly:

```nix
programs.agent.sandbox = {
  enable = true;
  allowModeSwitch = true;
};
```

`/sandbox on` and `/sandbox off` then request a mode for the next launch and
require confirmation. They never alter the running process; restart Agent to
apply the request. With switching disabled, the configured mode is mandatory.
YOLO remains independent of this setting. On Linux, Agent reports isolation as
unavailable rather than enabling a sandbox toggle.

## Extensions

Press `Esc` in the prompt to enter Vim NORMAL mode. Press `i` to return to INSERT, or press `Space Space` to choose a command.

Pause for 350 ms after `g` or `Space` in NORMAL mode to see the next keys grouped by action. Keep typing to finish the shortcut, or press `Esc` to cancel. Fast sequences skip the popup.

Press `Space ?` to find a shortcut by name or key sequence. Type `error`, select **Latest error** with the arrow keys and press Enter to jump to the same tool failure as `ge`. Key sequences are case-sensitive. Search shows where each shortcut works and explains unavailable actions. Press `Esc` to return to your draft without running anything. Use `/hotkeys` for Pi's built-in and registered shortcuts.

Open the transcript with `/vim` or `gr`. Use `/` to search and `ga` to see the actions for the current cell. Use `y` to yank into a Vim register and `p` to put it into the prompt. Use the `+` register to copy to the system clipboard. Press `q` to close the reader.

Press `Space s` to stash the draft or `Space S` to choose a stashed draft. The stash holds 30 drafts. Clear or stash a draft before inserting content from a transcript action.

### Working on a change

Start with `/doctor` to check the active model, workspace trust, extensions, executable availability, database, resource origins and telemetry configuration. It does not send a test request to the collector.

- Use `/tasks` to add tasks and update their status. The model can also use the `tasks` tool. Set a task to `parked` to pause it; resume it by setting it to `pending` or `running`. Parked tasks stay visible in a separate footer count. Task snapshots follow the current session branch across compaction and resume.
- The `code` tool finds definitions, references and symbols, and renames a symbol in every file that uses it. When an edit adds errors to a TypeScript, JavaScript or Nix file, its result lists them, so the model can fix them at once. See [Code intelligence](#code-intelligence).
- The `jobs` tool runs servers, watchers and slow commands in the background while the model works. A message wakes the model when a job ends or, if it asked for that, prints a given text. Use `/jobs` to watch the output and stop a job. Up to 8 jobs run at once, and all stop when you close, reload or switch the session. Jobs ask for approval like Bash commands. In the sandbox, network access lasts as long as the job.
- Background writers change files in their own copy of the project while the model works. Use `/patches` to review, apply or reject what they did. See [Background writers](#background-writers).
- Use `/review-code` for a read-only review with concrete findings. Without arguments it covers staged, unstaged and untracked changes.
- After a response, `/followup` opens any next steps the assistant explicitly suggested. Choosing one puts it in the editor for review; it is not sent automatically. Existing editor text is preserved.
- Use `/verify` to preview supported checks in the current directory and run one or all. It recognizes common package scripts, Vite+ tasks in a multiline tasks block, Cargo, Go and pytest projects. Selected commands execute project code and can change files. Press Esc to cancel. Results contain exit codes, elapsed time and bounded failure output. On long failures, the repair prompt preserves the first recognized diagnostic and final output, with omitted output marked. Choose `Fix this` to put the failed commands and their masked output in the editor, below any draft, then edit and send it. The sandbox runs checks offline.
- Set `verify.beforeFinish`, for example to `["check", "test"]`, to run those checks before Agent finishes a run that edited files. Agent runs the ones the project defines and sends failures back to the model, at most twice. It needs explicit workspace trust, and it runs project code without asking. Only the `edit` and `write` tools count as edits, including those of subagents. Press Esc to cancel the checks.
- Use `/goal <outcome>` to work on something until it is done. Agent drafts acceptance criteria and opens them in an editor. Change them if needed and submit to start, or cancel. Each time the model finishes, the `verifier` role checks every criterion independently, and the model continues with those that do not pass. The goal ends when all pass, when two rounds make no progress, or at the limit in `goal.rounds`, `goal.minutes` or `goal.costLimit`. Press Esc to interrupt and steer it with a message. Run `/goal` to see or stop it. It also ends with the session. It needs explicit workspace trust, and the verifier runs project commands.
- Use `/usage` to see session tokens, cache traffic, provider-reported and estimated costs, model breakdowns and slow tools. This works without an OTLP endpoint. Retry counts cover the current runtime. Main-agent counts reflect restarts following errors, and child counts use Pi retry events.
- Use `/runs` to inspect active and recent model, tool, compaction, verification and subagent operations. The in-memory timeline works without an OTLP endpoint and keeps at most 128 active and 200 recent operations for the current session. In wide TUI windows, the Activity HUD shows active subagents and briefly keeps their results visible.
- Set `usage.costLimit` to stop a run once the session has cost that many US dollars. Agent checks after each turn, when the tools have finished. A subagent's cost counts when it returns, so a batch can pass the limit. Some prices are estimates. After the limit, each new run stops after one reply.

`/verify` and manual checkpoints require an idle interactive session and explicit workspace trust. For a project with no other resource trust prompt, review its contents before launching with `--approve`.

### Code intelligence

The `code` tool and the errors in edit results come from language servers:

- TypeScript and JavaScript use the project's own TypeScript, version 7 or later, from `node_modules`.
- Nix uses `nixd` from `PATH`.

A server starts when it is first needed and stops after 10 minutes without use, because it can hold several hundred megabytes in a large project. It runs only in a trusted project, and not over SSH. In the sandbox it has no network access.

An edit waits at most 2 seconds for its errors. After that it goes on without them. Only errors in the edited file are listed, so still run the project's checks. A rename uses the normal `edit` tool for each file, so approvals and checkpoints apply. If one edit fails, the rename stops and says which files it changed. Subagents do not have the tool.

### File recovery

Agent saves a private snapshot before direct `edit` and `write` calls, including delegated calls. Shell commands and external editors are outside automatic capture. A skipped snapshot produces a warning and the edit can continue.

Use `/checkpoint path` or run `/checkpoint` and select changed files with Space and Tab. Use `/checkpoints` to preview or delete saved versions and `/restore` to select one file. Check the preview before approving. Restoring an absent-file snapshot removes the file. Agent checks for edits since preview and respects sandbox approval policy.

Snapshots include exact file contents, even when previews mask values. They live under the profile's `checkpoints/` directory, grouped by workspace. Keep this directory private. Restoring a file first saves the version it replaces as a manual snapshot. Manual snapshots stay until you delete them. Capture supports regular files up to 2 MiB inside the working directory and excludes links, Git metadata and recognized private paths. Restoration leaves the Git index and history alone.

When you go back to an earlier point with `/tree` or `/fork`, Agent lists the files that `edit` and `write` changed after it and offers to restore them. This needs `checkpoints.automatic` and explicit workspace trust. Changes that Bash made to other files are not captured, so they stay. Moving to a different branch of the conversation leaves files alone. In the sandbox, each file also goes through its approval policy.

### Plan on one model, build on another

Set `router.plan` and `router.build` to add the `agent/auto` model:

```json
{
  "router": {
    "plan": "anthropic/claude-opus-5-6",
    "build": "anthropic/claude-haiku-5-5"
  }
}
```

Select `agent/auto` with `/model`. The plan model explores, plans and makes the first edit. After the first successful `edit` or `write`, the session moves to the build model and stays there, also for later prompts. It loses its prompt cache only once. Start a new session, or go back in `/tree`, to plan again. The thinking level you select applies to both models. Summaries, memory drafts and subagents without a model of their own use the build model.

### Prompt templates

Give a [prompt template](prompts/) an optional task or focus, such as `/explore how roles are loaded`.

- Explore and plan with `/explore`, `/research`, `/discuss` and `/plan`.
- Make changes with `/implement`, `/fix`, `/refactor`, `/simplify`, `/optimize`, `/test` and `/document`. Use `/address-review` to work through review comments. It drafts replies but never posts them.
- Assess changes with `/audit`, `/review-code` and `/verify-claims`. `/verify` remains available for running supported project checks.
- Wrap up with `/reflect` or `/handoff`. Use `/commit-message` and `/pr-description` to draft text. Use `/commit` to stage and commit verified changes.

Override a template with the same filename in your profile's `prompts/` or a trusted project's `.agents/prompts/`. Use `--no-prompt-templates` to skip discovery.

### Bundled skills

Select [bundled skills](skills/) by group or name in Home Manager. The same options work under `extensions.skills` in a package override.

```nix
programs.agent = {
  enable = true;
  extensions.skills = {
    groups = [ "software-engineering" "agent-engineering" ];
    include = [ "session-handoff" ];
    exclude = [ "cli-design" ];
  };
};
```

All three lists default to empty. Agent combines the groups and individual names, removes duplicates, then applies exclusions. Nix checks names against the [catalog](skills/groups.json).

| Group                         | Skills                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `software-engineering`        | `requirements-analysis`, `brainstorming`, `codebase-exploration`, `implementation-planning`, `system-design`, `cli-design`, `debugging`, `refactoring`, `testing`, `code-review`, `verification`, `security-review`, `performance-analysis` |
| `agent-engineering`           | `skill-authoring`, `prompt-engineering`, `context-engineering`, `agent-tool-design`, `agent-orchestration`, `agent-evaluation`                                                                                                              |
| `delivery-and-operations`     | `git-workflow`, `infrastructure-design`, `workflow-automation`, `migration-planning`, `incident-analysis`                                                                                                                                   |
| `documentation-and-knowledge` | `documentation-research`, `technical-writing`, `knowledge-capture`, `session-handoff`                                                                                                                                                       |

Use `/skill:testing` to invoke an enabled skill directly. A loaded project or profile skill with the same name takes precedence. Pass `--no-skills` to skip bundled skills for a session. The `skills.enable` switch controls the `/skill` installer independently.

Each skill lives under `skills/<name>/SKILL.md`. Keep templates in `assets/`, runnable helpers in `scripts/`, and longer explanations in `references/` alongside that file. Agent packages these files together. Resolve their paths relative to the skill directory.

### Project skills

Run `/skill` to search skills.sh. Open a result to read its `SKILL.md`. Before you install, the review shows every file, apart from binary files and files over 64 KB. You can also use `/skill add owner/repo@skill` or paste a GitHub or skills.sh link into `Add source`.

The installer copies approved skills into `.agents/skills` in the current project. Use `Manage installed` or `/skill list` to see which copies `/skill` can update or remove. A directory without a regular `SKILL.md` is local even if an old install record exists. After a successful change, choose `Reload now` to load the new project skills in Pi.

### Interviewer

Ask the agent to use `ask_user` to collect answers in the interactive terminal. Other modes, such as print and RPC, do not offer the tool to the model. Use the arrow keys to move through choices. Press `Shift+Tab` to go back, or press `Alt+S` to skip an optional question. On the review screen, select an answer to edit it or select `Submit answers` to send the batch. Press `Esc` to cancel the batch.

### Memory

Enter `/memory <what-to-remember>` in the terminal. A subagent uses your current model to draft the memory. Review the draft, open the original input if you need to compare it, and select `Save memory` to store the draft. If you select `Reject`, you can edit the draft, ask the subagent to rewrite the original input again, or cancel.

The database is `$XDG_DATA_HOME/agent/memory.db` when `XDG_DATA_HOME` is an absolute path. Otherwise, the default is `~/.local/share/agent/memory.db`. Set `programs.agent.extensions.memory.databasePath` in Home Manager to use a different absolute path.

New memories default to the project containing the current directory. Agent uses the nearest Git root, falling back to the current directory. Prefix the text with `--global`, `--session` or `--project` to choose a scope. Older entries retain their IDs and timestamps and appear as legacy memories.

Use `/memory list`, `/memory search <terms>` or `/memory recall` to browse, select or dismiss entries. `/memory list` takes no other words, so `/memory list of endpoints` drafts a memory. Use `/memory edit`, `/memory forget` or `/memory export` to manage one entry. Export writes a new JSON file in the current directory. Session memories use append-only branch history, so editing or forgetting one leaves its previous entries in that history.

In explicitly trusted projects Agent can include matching project memories in model requests. Global and legacy entries require manual selection. A project memory matches when it shares two topic words with your prompt, or one word of at least seven letters. Common words such as `file` and `change` do not count. For each prompt, selected entries, session memories and matching project entries share a limit of five new items and the configured token budget.

Agent adds each memory to the conversation once, after your prompt, and stores it in the session. Earlier messages stay unchanged, so the provider can reuse its prompt cache. A memory can be recalled again after compaction. Selecting or dismissing an entry applies to the current branch and survives resume. If you edit, dismiss or forget a memory, the copy already in the conversation stays until compaction. Use `memory.autoRecall = false` to disable automatic project matching. Search uses SQLite FTS5 when available and falls back to local word matching.

### Subagents

Ask the agent to list subagent roles or to delegate work to a named role. For example, ask it to use `scout` to find where the CLI loads its configuration.

The [bundled roles](agents/) have different tool permissions.

| Tools                          | Roles                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read and search                | `scout` traces code, `analyst` defines acceptance criteria, `architect` designs interfaces, and `planner` orders implementation steps.                                                                        |
| Read and search                | `reviewer` checks changes, `security-auditor` examines trust boundaries and dependencies, and `docs-reviewer` checks documentation against the code.                                                          |
| Edit and write without a shell | `implementer` makes scoped changes, `simplifier` removes complexity, `documentarian` maintains documentation, `agent-engineer` improves agent tools and workflows, and `integrator` resolves patch conflicts. |
| Edit and write test files only | `tester` covers expected behavior, edge cases, and failures. It is restricted to test directories and `.test.*` or `.spec.*` files and cannot use a shell.                                                    |
| Shell access                   | `researcher` consults external sources, `verifier` checks implementation claims, `performance-auditor` runs benchmarks, and `evaluator` compares agent workflows.                                             |
| Shell access, edit, and write  | `debugger` reproduces failures, fixes their causes, and reruns the failing checks.                                                                                                                            |

Roles receive no skills by default. Add `skills: [terminal-ui]` to a role's frontmatter to select an enabled parent skill. Project skills require explicit trust. If a skill is unavailable, only the task that needs it fails. Incomplete child responses are labeled truncated or deferred, with available partial output preserved. Each task returns at most 16 KB and a batch shares about 45 KB. Longer output keeps its start.

Set `subagents.rolesDir` to use your own set of packaged roles. To add or override one role in your profile, save a Markdown file in the `agents/` subdirectory of your pi configuration directory. If you use `--agent-dir`, put `agents/` inside that directory. For example, save this as `agents/scout.md` to override the shipped `scout`.

```markdown
---
name: scout
description: Finds relevant code and reports file paths.
---

Find the files relevant to the task. Summarize your findings with file paths.
```

By default, the child can use `read`, `grep`, `find`, and `ls`. Set `tools` to a YAML list such as `[read, edit, write]` to select tools for a role. You can also include `bash`. An empty list disables all tools. Set `model` to a `provider/model-id` to select a different model. The child uses the pi profile's credentials and environment variables for authentication, and your settings for the shell, retries, compaction, thinking budgets and images.

The name `tester` is reserved for a test-only role. This restriction also applies to profile, project, and custom `rolesDir` definitions. Agent rejects the role if it requests `bash` and allows edits and writes only to test files. Rename your role if it needs broader access.

Put project roles in `.agents/agents/`. These override legacy `.pi/agents/` roles, which override profile and then bundled defaults. Review those files before granting project trust. For a workspace with only role files, start the CLI with `--approve` or use saved project trust. A trusted project role takes precedence over a user role with the same name.

If you specify `--tools`, a child can use only the selected tools that its role permits. `--exclude-tools` also applies to children.

Each child uses a fresh conversation in the current workspace. For review, run a successful `git diff HEAD` first, then set `includeLastDiff: true` on the read-only `reviewer` task. Agent passes that bounded, redacted result to the reviewer only in an explicitly trusted workspace; it does not add the patch to the parent's delegation prompt. A later Bash result or session branch change invalidates the diff. Untracked files are not included, so name relevant untracked paths in the task separately. The parent waits for the batch, which can run up to four read-only tasks at a time by default. If a batch includes a role with `edit`, `write`, or `bash`, its tasks run one at a time. Enable the macOS sandbox to isolate the filesystem access of child tools.

Use `alternatives` instead of `tasks` to compare two or more independent Bash-capable candidates. Each starts from the same committed `HEAD` in a detached clone, not from staged, unstaged, or untracked workspace changes. Skills and project context files are withheld. On macOS, each candidate runs under a network-denied Seatbelt profile, even when the parent sandbox is off. Only a bounded, redacted diff is returned; the temporary clone is removed, and Agent never merges or applies it. Alternatives require an explicitly trusted local Git repository with a committed `HEAD`; unsupported or unisolated cases fail closed. They are preview-only and currently unavailable outside macOS.

#### Background writers

Ask for larger independent changes to run in the background, or let the model use `writers` instead of `tasks`. Each writer gets its own copy of the project, including uncommitted and untracked files but not ignored or private ones such as `.env`. The model goes on with other work, and a message wakes it when a writer ends.

Nothing changes in your project until you apply a patch. Enter `/patches` to read each report and diff, then:

| Key | Action                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------- |
| `a` | Apply the patch. Agent saves a checkpoint of each file first and leaves your Git index alone.                         |
| `s` | Send it back with a comment. The writer continues in the same copy.                                                   |
| `m` | After a conflict, start an `integrator` that merges the patch into the current files. You review that result as well. |
| `r` | Reject the patch and lose its changes.                                                                                |
| `x` | Stop a writer.                                                                                                        |

After you close the panel, the model learns what you decided. If you applied a patch, it also continues, to run the project's checks. Writers cannot run most checks themselves, because their copies have no installed dependencies.

Writers need macOS, the terminal interface, an explicitly trusted workspace and a session that starts in the root of a local Git repository with a commit. They run without network access under Seatbelt, even when the parent sandbox is off, and cannot use skills. A patch can hold at most 4 MB. Patches that you have not applied are lost when the session ends.

#### Automatic routing

Automatic routing is disabled by default. Enable it under `programs.agent.extensions.subagents.routing` in Home Manager, or in the `subagents.routing` object in `AGENT_BUNDLED_EXTENSIONS`:

```json
{
  "subagents": {
    "routing": {
      "enable": true,
      "trace": "scout",
      "review": "reviewer",
      "timeoutMs": 60000
    }
  }
}
```

The first version recognizes only the exact requests `Trace <symbol>`, `Where is <symbol> defined?`, and `Review <relative-file-path>`. It starts at most one read-only specialist for an explicitly trusted workspace, then adds bounded, redacted evidence after your prompt for the parent to verify. The evidence stays in the session. The parent retains responsibility for the answer. Automatic routing requires the `subagent` tool to be active and skips unavailable, writable, or model-overriding roles. `trace` and `review` can each be set to `null` to disable that route.

Prompt guidance helps the parent decide whether to delegate other requests. This works with or without automatic routing. Both can add child latency and model usage. If an automatic child fails or times out, Agent shows a warning and the parent continues with its original request.

To disable automatic routing:

```nix
programs.agent.extensions.subagents.routing.enable = false;
```

### Telemetry

The CLI can send metrics and traces for the main agent and its subagents. A trace shows how model calls, tools, and subagents fit within a run. The data includes model and tool names, outcomes, durations, token counts, and cost in USD. Pi uses the provider's billed cost when available and a catalog estimate otherwise. The export excludes prompts, responses, tool inputs and outputs, file paths, and raw errors.

The local session also records usage for delegated tasks and memory drafts, including retries with reported usage. Exported measurements include time to first token, child queue delays, retry sources and compaction. Token and cost metrics carry an `agent.usage.source` attribute, which separates messages from tools, compaction, branch summaries and prompt cache warming. Sandbox approvals report what was requested, the result and who decided: you, the policy, a missing approver or the preview limit. Counters also cover interviews, skill changes, checkpoints, restores, memory actions and your own `!` commands. No memory contents, commands or task titles are included. A tool name that no loaded tool uses is exported as `_other`.

Each check started through `/verify` reports its duration and outcome under `agent.verification`. The export excludes the command, working directory and check output.

Start an OpenTelemetry Collector with its OTLP HTTP receiver on port 4318. Set the destination when you start the agent.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 agent
```

For a remote collector, set the same variable to its HTTPS URL. If it requires authentication, set `OTEL_EXPORTER_OTLP_HEADERS` to the required headers. The exporter uses OTLP over HTTP with Protobuf. The standard per-signal endpoint and header variables can override the shared values. Each process exports a random `service.instance.id`, so a collector can tell agents that run at the same time apart. Set `OTEL_RESOURCE_ATTRIBUTES` to add your own attributes.

OTLP export is off until you configure an endpoint. Set `OTEL_SDK_DISABLED=true` to turn it off when an endpoint is configured.

## Development

Requires Node.js 26 and the pnpm version pinned by `devEngines.packageManager`. `nix develop` provides both. `vp install` downloads the pinned pnpm when yours differs. Running `pnpm` directly with another version stops with `ERR_PNPM_BAD_PM_VERSION`; use `vp install`, `nix develop` or `pnpm --pm-on-fail=download install`.

```bash
vp install        # install dependencies (runs `vp config` via prepare)
vp run build      # bundle cli.ts to dist/cli.mjs
vp run test       # build, then run tests with coverage
vp run check      # format, lint and type check
vp run knip       # find unused files and dependencies
vp run validate   # run check, knip and test
vp run dev        # rebuild on change
```

The CLI tests run the built `dist/cli.mjs`, so build before running `vp test` directly. The pre-commit hook runs `vp check --fix` on staged files and `nixfmt` on staged Nix files. The pre-push hook runs `vp run validate`. After a merge that changes `pnpm-lock.yaml`, a hook reminds you to run `vp install`.

### Nix builds and checks

Normal Nix package builds and Home Manager installs do not run the full test suite. They still check the installed executable and bundled runtime assets. Test-only changes do not invalidate the production package.

Run the sandbox-compatible test suite explicitly, or run it along with all other flake checks:

```bash
system=$(nix eval --impure --raw --expr builtins.currentSystem)
nix build ".#checks.${system}.tests" --no-link -L
nix flake check -L
```

Native macOS sandbox tests remain outside the Nix builder; run them with `vp test run tests/sandbox/macos-` after building the CLI.

### Repository layout

Register bundled extensions in `extensions/index.ts`. The CLI passes the enabled factories to pi. Review project resources under `.agents/` and legacy roles under `.pi/agents/` before trusting the project. This repository includes ten local development skills under `.agents/skills/`. The installed Pi documentation is in `node_modules/@earendil-works/pi-coding-agent/docs/`.

For shared non-UI functions, add modules under `lib/src/`, export them from `lib/src/index.ts`, and import them through `@devastion/lib`. The terminal UI uses the workspace package subpath `@devastion/lib/ui`:

- Put all shared terminal UI components in `lib/src/ui/` and export them from `lib/src/ui/index.ts`.
- Add representative render states to `lib/tests/ui/gallery.ts`.
- Test UI behavior using `lib/tests/ui/harness.ts` and `vite-plus/test`. Check terminal-cell widths and applicable ASCII, Unicode and Nerd Font glyph sets.
- Add shared non-UI tests under `lib/tests/`. Do not add package export paths beyond `.` and `./ui` in `lib/package.json`.

Use `vp run focus <path>` for focused tests that launch the CLI; it builds first and skips coverage. Use `vp test run <path>` for focused unit tests that do not need `dist/`. Run `vp run validate` for the complete check. After a dependency change, run `nix build .#agent.pnpmDeps --rebuild --no-link` and copy the reported hash to `pnpmDeps` in `nix/package.nix`.
