---
name: implementation-planning
description: Break an agreed change into dependency-ordered edits, decisions, and verification steps before implementation.
---

Map each acceptance criterion to an existing entry point and the test or observation that would demonstrate it. Trace all consumers of a changed contract, including generated artifacts, configuration, and package wrappers.

Organize work into independently checkable increments. Put a compatibility layer before migrating callers when versions can coexist. Identify actual dependencies and edits that would conflict if done concurrently. Include a way to undo risky steps.

For each increment, give affected paths, intended behavior, and a specific check with an expected result. Distinguish checks already run from planned checks. Surface unresolved decisions before the step they block.
