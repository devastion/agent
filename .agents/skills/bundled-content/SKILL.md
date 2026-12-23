---
name: bundled-content
description: Add, change, rename or remove bundled prompts, skills and subagent roles. Use when editing prompts/, skills/, agents/ or role parsing.
---

Give each kind its own part of a job. A prompt starts the job: default target, limits, delegation and output. A skill holds the full method. A role states what the parent must supply and what it returns, because a child starts with no conversation history. Bundled skills are off by default, so a prompt and a role must also work without them. If they conflict, the prompt wins.

Start each prompt with `${@:-default}` so it works without arguments. Write a skill description that says what it does and when to use it, because the model chooses from that line alone. `tests/prompt-size.test.ts` fails when the system prompt, the tools or the skill list grow by more than 10%. Shorten the text first, and record the new size only when it is worth sending in every session.

Define roles in `agents/<name>.md` with `name`, `description` and a `tools` list. `extensions/subagents/roles.ts` accepts `read`, `grep`, `find`, `ls`, `edit`, `write` and `bash`, and defaults to the four read-only tools. Grant the fewest tools the role needs. A role with `edit`, `write` or `bash` makes its whole batch run one task at a time. `tester` is reserved for a test-only role and cannot request `bash`.

After a rename, search for the old name in `README.md`, `AGENTS.md`, `skills/groups.json`, `nix/package.nix`, `tests/workflows.test.ts`, `tests/subagents/` and the other prompts, skills and roles. Run `vp run build`, then `vp test run tests/workflows.test.ts tests/subagents`.
