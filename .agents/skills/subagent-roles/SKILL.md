---
name: subagent-roles
description: Add or change bundled subagent roles, their tools and their documentation. Use when editing agents/*.md, role parsing or delegation limits.
---

Define roles in `agents/<name>.md` with `name`, `description` and a `tools` list. `extensions/subagents/roles.ts` accepts `read`, `grep`, `find`, `ls`, `edit`, `write` and `bash`, and defaults to the four read-only tools. Grant the fewest tools the role needs. A role with `edit`, `write` or `bash` makes its whole batch run one task at a time.

`tester` and `test-writer` are reserved for test-only roles and cannot request `bash`. Children start with no conversation history, so state the expected output in the role. Skills are opt-in through `skills`.

Update the role table in `README.md` and the guidance in `AGENTS.md` when permissions change. Run `vp test run tests/subagents` after `vp run build`.
