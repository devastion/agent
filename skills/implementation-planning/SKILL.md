---
name: implementation-planning
description: Order an agreed change into checkable steps. Use when scope and approach are settled and the work spans several files.
---

Map each acceptance criterion to an existing entry point and the test or observation that would demonstrate it. Trace all consumers of a changed contract, including generated artifacts, configuration, and package wrappers.

Organize work into independently checkable increments. Change callers together with the contract. Add a compatibility layer only when old and new versions must run at the same time. Identify actual dependencies and edits that would conflict if done concurrently. Include a way to undo risky steps.

For each increment, give affected paths, intended behavior, and a specific check with an expected result. Distinguish checks already run from planned checks. Surface unresolved decisions before the step they block.
