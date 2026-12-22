---
description: Review code changes and report actionable findings without modifying code.
argument-hint: '[diff, revision range, or focus]'
---

Review: ${@:-the staged, unstaged, and relevant untracked changes}

Keep the review read-only. Do not edit files, stage changes, or run auto-fixes. Establish the comparison base and inspect the surrounding code, callers, and tests. Look for regressions introduced by the change, especially at boundaries and on failure paths. For a large or risky change, also give the `reviewer` subagent the full diff in its task, because it has no shell and cannot see this conversation. Check its findings before you report them.

Lead with findings ordered by severity. For each, cite `path:line`, describe a concrete trigger and impact, and suggest the smallest correction or test that would expose the problem. Separate open questions from confirmed defects. If you found no actionable issues, say so. State what you reviewed and what remains unverified.
