---
description: Review code changes and report actionable findings without modifying code.
argument-hint: '[diff, revision range, or focus]'
---

Review: ${@:-the staged, unstaged, and relevant untracked changes}

Keep the review read-only. Do not edit files, stage changes, or run auto-fixes. Establish the comparison base and inspect the surrounding code, callers, and tests. Look for regressions introduced by the change, especially at boundaries and on failure paths. For a large or risky change, run a successful `git diff HEAD` in the trusted workspace and set `includeLastDiff: true` on the read-only `reviewer` subagent task. This attaches that session's bounded, redacted diff directly to the child without copying it into your delegation prompt. A later Bash result or session branch change invalidates it. Untracked files are not included; give the reviewer their paths separately. Verify important findings against the files before reporting them.

Lead with findings ordered by severity. For each, cite `path:line`, describe a concrete trigger and impact, and suggest the smallest correction or test that would expose the problem. Separate open questions from confirmed defects. If you found no actionable issues, say so. State what you reviewed and what remains unverified. When findings exist, end with `### Next steps` and one short, independently selectable action per finding, up to eight. Omit the section when no concrete action remains.
