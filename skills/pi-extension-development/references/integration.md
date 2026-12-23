# Pi extension integration

## Find the contract

Check the installed `@earendil-works/pi-coding-agent/package.json` against the project's pin. Start with `docs/extensions.md`, the nearest example under `examples/extensions/` and the exported declarations under `dist/`. Agent also copies docs and examples into `dist/pi/`. Check build freshness before relying on them. Its copied package manifest describes Agent, so use the dependency version for pi.

If dependency access fails, check the path with `/sandbox explain <path>` when available. Use readable version-matched docs to establish documented behavior. Flag anything still requiring declarations or a runtime check. Treat examples as independent extensions with their own contracts.

## Pick a lifecycle boundary

| Purpose                          | Check                                                                                                                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a command or tool            | `registerCommand` or `registerTool`. Guard interactive dialogs by mode and UI availability. Test cancellation with `ctx.signal`.                                                                            |
| Contribute prompts and skills    | `resources_discover` runs after `session_start`. Check `getCommands()` for collisions and honor resource-disable flags.                                                                                     |
| Gate a tool or change its result | `tool_call` runs before execution. `tool_result` can patch an executed result. Observe `tool_execution_end` for a final status even when a call was blocked.                                                |
| Finish a run                     | `agent_end` can precede retries. Use `agent_before_settle` for a continuation and `agent_settled` for final notifications. Preserve earlier handlers' decisions.                                            |
| Maintain state                   | Rebuild branch state from `sessionManager.getBranch()` on start and tree changes. Cancel work and remove listeners on `session_shutdown`. Check ownership before disposing resources shared across reloads. |

## Check Agent wiring

- Follow `extensions/register-extensions.ts` through the main factories and `childExtensions`. Child sessions use their own resources and tools. Inspect `lib/sessions/child-session.ts` and `extensions/subagents/roles.ts` before assuming a child inherits a capability.
- Use the existing trust, sandbox and UI helpers. A host-side filesystem or shell call does not inherit the tool worker's isolation.
- For an option, update `extensions/config.ts`, run `pnpm run update:options` and check whether `nix/extension-options.nix` needs a type override. For a bundled skill, update `skills/groups.json`. Check the copy rules in `vite.config.ts`.
- Run the focused tests and build. Try `PI_OFFLINE=1 node dist/cli.mjs --help` for startup. For discovery, send `{"type":"get_commands"}` in RPC mode with an isolated agent directory, then check enabled and disabled cases. Startup alone cannot prove a command works. Avoid sending a model prompt for offline checks.
