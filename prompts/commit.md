---
description: Organize verified changes into cohesive Git commits.
argument-hint: '[scope or grouping instructions]'
---

Commit scope: ${@:-the verified changes requested in this session}

Inspect Git status and both staged and unstaged diffs. Identify relevant untracked files. Preserve unrelated work and existing staging. If ownership or scope is unclear, ask before staging or committing.

Group changes by intent, keeping tests and docs with the behavior they describe. Verify each group and stage only its intended paths or hunks. Review the staged diff for unrelated edits, secrets, and generated noise. Stop if checks fail or the group cannot be isolated safely.

Use the project's commit conventions. Keep hooks and signing enabled. Do not rewrite history or push. Report the resulting commit hashes, subjects, checks, and remaining working tree changes.
