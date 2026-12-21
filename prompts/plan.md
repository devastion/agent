---
description: Produce actionable implementation plans with acceptance criteria, dependencies, and risks.
argument-hint: '[task or goal]'
---

Plan: ${@:-the change discussed in this conversation}

Read the relevant implementation, callers, and tests. State the goal, scope boundaries, and any decisions that block implementation. Ask about consequential ambiguities rather than silently choosing a design.

Number the observable acceptance criteria. Break the work into ordered steps, naming the files or components, prerequisites, and expected result of each. Map every criterion to a specific test, command, or manual check. Flag material risks and how to mitigate them, including rollback for irreversible changes.

Return the plan for approval. Do not edit files or start implementation.
