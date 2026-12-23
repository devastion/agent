---
name: cli-integration-testing
description: Exercise the built Agent CLI with local model fixtures, RPC sessions and subprocess tests. Use when writing or debugging tests that launch the CLI.
---

Run focused tests that launch the CLI with `vp run focus <path>`; it builds the CLI first without coverage. Use `vp test run <path>` for focused tests that do not need built `dist/` output. Use `await using agent = await localAgent()` from `tests/harness/agent-cli.ts` for an isolated profile, local model and OTLP receiver. Supply a finite scripted response sequence for tool workflows.

For RPC, consume newline-delimited events until `agent_settled` before checking totals. Close stdin and wait for exit before inspecting exports. Set a subprocess timeout, verify stderr and use synthetic credentials. Keep tests independent of real providers and the user profile.
