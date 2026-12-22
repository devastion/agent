---
description: Preserve essential session context for another agent or future session.
argument-hint: '[task or focus]'
---

Prepare a handoff for: ${@:-the current session}

Write a short, self-contained note for someone who cannot see this conversation. State the goal, acceptance criteria, constraints, and decisions with their rationale. Distinguish approved work from proposals. If the `session-handoff` skill is available, use its outline.

Check the current branch, revision, and working tree where available. Point to changed files and key `path:line` references. Separate completed work from pending changes and unrelated edits. Record checks run, outcomes, and anything unverified.

End with blockers and the next concrete action, including a command if useful. Omit credentials and private data. Return the note in chat without modifying files.
