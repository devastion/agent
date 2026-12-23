---
name: agent-orchestration
description: Coordinate authorized subagents when work can be isolated, delegated, and independently verified.
---

Check the active delegation rules and available roles. Identify tasks with independent evidence or disjoint edit scopes. Keep tightly coupled decisions together. For Agent's `subagent` tool, use the [execution modes and recovery procedure](references/execution-modes.md) before splitting substantial work or resuming a partial batch.

Give each child a scoped goal, relevant facts, permitted actions, ownership boundaries, and a concrete return format. Share the minimum context needed. Serialize writers that touch the same state and stop dependent work if a prerequisite fails.

Inspect returned evidence and actual changes. Resolve conflicting conclusions against the primary source. Reconcile each incomplete task with the files on disk before deciding what remains. Run integration checks in the parent and report residual gaps.
