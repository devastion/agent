# Choosing an Agent subagent mode

Keep small or tightly coupled edits in the parent. Call `subagent` without arguments to inspect the available roles and their actual tools. Respect the configured batch and concurrency limits.

| Need                                          | Choose                                 | Workspace and result                                                                                                                                                                       |
| --------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Independent investigations                    | One `tasks` batch of read-only roles   | Shared workspace, concurrent up to the limit.                                                                                                                                              |
| Ordered edits or checks against current files | Ordinary `tasks`                       | A single role with `edit`, `write` or `bash` serializes the whole batch. Make separate calls when one task needs another's output.                                                         |
| Compare competing implementations             | `alternatives` with at least two tasks | Isolated local macOS previews from committed HEAD. Uncommitted edits are absent. Review the diffs, which are never applied automatically.                                                  |
| Disjoint patches while the parent continues   | `writers`                              | Each writer starts from a copy including local changes. Keep ownership separate until the user reviews patches in `/patches`. Run dependency-based checks in the parent after application. |

Use previews and writers only where the runtime supports them. Both reject roles with required skills. A role described as a verifier can still have shell access. Check its tools before grouping it with read-only investigations.

## Recover a partial batch

1. Match each result to its task by position and scope. A batch error can contain completed work. If the user stopped work, wait for direction before continuing.
2. Inspect the working tree for ordinary edits, including partial edits from failed or cancelled tasks. For writers, check the writer ID and patch status. A ready patch is still pending review.
3. Keep verified work. Request only missing evidence for a truncated answer. Resume only outstanding authorized work after checking prerequisites and ownership again. Never replay an entire batch just because one task failed.
4. Verify the combined result after changes land. Report pending patches, unapplied previews and unresolved tasks separately.
