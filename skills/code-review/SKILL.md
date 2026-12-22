---
name: code-review
description: Find defects, compatibility breaks and missing tests in a change. Use when reviewing a diff, branch or pull request.
---

Establish the comparison base and which staged, unstaged, and new files are in scope. Read changed contracts together with callers and relevant tests. Trace a realistic input through the old and new paths, especially default settings, partial failure, and cleanup.

For each concern, try to disprove it using guards, upstream validation, or existing tests. Distinguish newly introduced defects from unrelated pre-existing issues. Tie a missing test to a specific behavior at risk.

Lead with findings ordered by impact. Give the changed location, trigger, observable consequence, and a focused way to verify the fix. If no findings remain, state the scope and untested areas.
