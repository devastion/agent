# Agent

Agent is a personal coding agent CLI built on [pi](https://github.com/earendil-works/pi). It bundles extensions for checkpoints, subagents, background writers, memory, verification, a Vim editor and usage limits. It also ships curated skills, prompt templates and subagent roles. On macOS it can run every tool inside a Seatbelt sandbox.

## Install

### npm

```sh
npm install -g @devastion/agent
```

The package is not on the npm registry yet. On 2026-12-23, `npm view @devastion/agent` returned 404. Until it is published, use Nix or build from a checkout.

The package requires Node.js 26.

### Nix

From a checkout, on aarch64-darwin, aarch64-linux or x86_64-linux:

```sh
nix run .#agent -- --help
nix profile add .#agent
```

Home Manager, with this flake as the `agent` input:

```nix
{ inputs, ... }:
{
  imports = [ inputs.agent.homeManagerModules.default ];

  programs.agent = {
    enable = true;
    extensions.checkpoints.retention = 40;
    sandbox.enable = true; # macOS only
  };
}
```

## Usage

```sh
agent                                  # interactive session
agent --help                           # all options
agent -p "Summarize this repository"   # print one answer and exit
agent --no-session -p "Explain cli.ts" # same, without saving the session
```

Run `/login` in an interactive session to authenticate a model provider.

### Commands

| Command                                  | Purpose                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `/doctor`                                | Inspect configuration, the sandbox and where resources come from                                                    |
| `/checkpoint [path]`                     | Save a private snapshot of a workspace file                                                                         |
| `/checkpoints`                           | Browse, preview and delete saved checkpoints                                                                        |
| `/restore`                               | Preview a checkpoint and restore it                                                                                 |
| `/undo`                                  | Undo the last prompt and restore the files it changed, including Bash changes                                       |
| `/redo`                                  | Redo the last `/undo`                                                                                               |
| `/verify`                                | Discover and run the project's checks                                                                               |
| `/plan-mode [on\|off]`                   | Read-only planning that ends with your approval                                                                     |
| `/history <query>`                       | Search earlier sessions in this project and switch to one                                                           |
| `/sandbox status`                        | Show the active policy. Other subcommands: `explain`, `on`, `off`, `add`, `remove`, `list`, `reset`, `diff`, `help` |
| `/yolo on\|off\|status`                  | Skip prompts for destructive commands and overwrites. Policy denials still apply                                    |
| `/skill find\|add\|list\|remove\|update` | Find and install skills.sh skills for the project                                                                   |

`/checkpoint`, `/checkpoints`, `/restore`, `/undo`, `/redo` and `/verify` work only in an interactive, idle session in a trusted workspace.

Other commands: `/goal`, `/followup`, `/patches`, `/jobs`, `/tasks`, `/memory`, `/usage`, `/runs` and `/vim`.

## Configuration

- **Profile directory.** Settings, credentials, sessions, checkpoints and sandbox overrides live in `~/.agents/agent`. Override it with `AGENT_CODING_AGENT_DIR` or `--agent-dir <dir>`. Project settings are read from `.agents/settings.json`.
- **Settings.** pi's `settings.json`, `keybindings.json` and `models.json` in the profile directory. In Home Manager, use `programs.agent.settings`, `keybindings` and `models`. Set `mutableSettings` to merge them into a writable file instead.
- **Bundled extensions.** `AGENT_BUNDLED_EXTENSIONS` takes a JSON object keyed by extension. Every extension has `enable`, and the schema in `extensions/config.ts` defines the rest. An unknown key is an error. Example:

  ```sh
  AGENT_BUNDLED_EXTENSIONS='{"checkpoints":{"retention":40},"usage":{"costLimit":5}}' agent
  ```

  In Nix, set `programs.agent.extensions` or override the package with `extensions = { … }`. The Nix options are generated from the same schema.

- **Skills.** `skills.groups`, `skills.include` and `skills.exclude` select bundled skills. The groups are defined in `skills/groups.json`. `/skill` installs project skills into `.agents/skills`.
- **Telemetry.** Traces and metrics export over OTLP `http/protobuf` only when `OTEL_EXPORTER_OTLP_ENDPOINT` (or the per-signal variable) is set. `OTEL_SDK_DISABLED=true` turns export off. In Nix, `extensions.telemetry.serviceName` and `extensions.telemetry.otlp.*` set wrapper defaults.
- **Sandbox (macOS).** `AGENT_SANDBOX_POLICY` names a JSON policy with `network` and `destructiveCommands` (`ask`, `deny` or `allow`), `extraReadPaths`, `deniedPaths`, `allowedEnvironmentVariables`, `redactEnvironmentVariables`, `redactionFile` and `protectRepository`. Home Manager writes the policy from `programs.agent.sandbox`. With `protectRepository`, the workspace's Git config, Git hooks, `.agents` and `.pi` are read-only. `/sandbox add` and `/sandbox remove` store overrides in `sandbox-overrides.json` in the profile directory, and they take effect after a restart. In the sandbox, external extensions and the `install`, `update`, `remove`, `list`, `config` and `mcp` commands are disabled.
- **Limits.** `usage.costLimit` stops a run at a session cost in USD. `goal.rounds`, `goal.minutes` and `goal.costLimit` bound `/goal`. `subagents.taskLimit` and `subagents.parallelLimit` bound delegation. `toolTimeout.minutes` stops a run when one tool call runs longer than this.
- **Run safeguards.** `loopGuard` steers and then stops a run that repeats the same step. `outputDigest` adds the start and error lines of long Bash output. `notifications` sends an OSC 777 terminal notification (OSC 99 in Kitty) when a run of at least 10 seconds ends or waits for you. `checkpoints.bash` captures files that Bash changes, so `/undo` and rewinds can restore them.

## Development

```sh
nix develop            # Node 26, pnpm, ripgrep, fd, nixfmt
pnpm install
vp run build
node dist/cli.mjs --help
vp run validate        # check, knip, tests with coverage
```

Focused work:

```sh
vp test run tests/sandbox/approvals.test.ts   # one file
vp run unit                                   # skip integration tests
pnpm run update:options                       # after changing extensions/config.ts
```

See [AGENTS.md](AGENTS.md) for the repository map, conventions and contributor skills.

## License

MIT
