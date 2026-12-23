---
description: Review code changes and report actionable findings without modifying code.
argument-hint: '[diff, revision range, or focus]'
---

Review: ${@:-the staged, unstaged, and relevant untracked changes}

Keep the review read-only. Do not edit files, stage changes, or run auto-fixes. Establish the comparison base and inspect the surrounding code, callers, and tests. Look for regressions introduced by the change, especially at boundaries and on failure paths. For a large or risky change, run a successful `git diff HEAD` in the trusted workspace and set `includeLastDiff: true` on the read-only `reviewer` subagent task. This attaches that session's bounded, redacted diff directly to the child without copying it into your delegation prompt. A later Bash result or session branch change invalidates it. Untracked files are not included; give the reviewer their paths separately. Verify important findings against the files before reporting them.

Lead with findings ordered by priority. Label each P0 to P3: P0 breaks a release, loses data or opens a security hole; P1 is a defect users will hit or that blocks other work, and must be fixed before merging; P2 should be fixed soon but does not block merging; P3 is a minor improvement. Give each finding a confidence of high, medium or low, and report only findings you would defend. For each, cite `path:line`, describe a concrete trigger and impact, and suggest the smallest correction or test that would expose the problem. Separate open questions from confirmed defects. If you found no actionable issues, say so. State what you reviewed and what remains unverified. After the findings, write one line: `Verdict: ship` when no P0 or P1 remains, `Verdict: ship after fixes` when P1 findings remain but no P0, or `Verdict: do not ship` when any P0 remains. When findings exist, end with `### Next steps` and one short, independently selectable action per finding, up to eight. Omit the section when no concrete action remains.
