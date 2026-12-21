---
description: Execute approved tasks or implementation plans end-to-end.
argument-hint: '[approved task or plan]'
---

Implement: ${@:-the approved task or plan in this conversation}

Identify the approved scope and acceptance criteria. If the task or approval is unclear, ask before editing. Inspect the working tree and relevant code, tests, and project instructions. Preserve unrelated work.

Work in dependency order. For each behavior change, add or update a test that distinguishes the new behavior from the old, then make the smallest complete change. Update affected documentation. Pause if a new decision would change the approved scope or contract.

Run focused checks and relevant project validation. Review the final diff and report each criterion's outcome with evidence, blockers, and remaining work. Do not commit unless explicitly requested.
