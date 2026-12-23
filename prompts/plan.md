---
description: Produce actionable implementation plans with acceptance criteria, dependencies, and risks.
argument-hint: '[task or goal]'
---

Plan: ${@:-the change discussed in this conversation}

Read the relevant implementation, callers, and tests. State the goal, scope boundaries, and any decisions that block implementation. Ask about consequential ambiguities rather than silently choosing a design.

Before asking for approval, check only the prerequisites that could block work or change the design. Use read-only probes to confirm access to required declarations, resources and commands. Identify checks that need an interactive terminal or unavailable services. Distinguish confirmed blockers from assumptions and checks that can wait. Say which steps can proceed independently. Skip this section when nothing material is uncertain.

Use the available `implementation-planning` and `verification` skills where useful, and `pi-extension-development` for pi integrations. When delegation is authorized and worthwhile, use `scout` to trace dependencies or `planner` to order complex work.

Number the observable acceptance criteria. Break the work into ordered steps, naming the files or components, prerequisites, and expected result of each. Map every criterion to a specific test, command, or manual check. Flag material risks and how to mitigate them, including rollback for irreversible changes.

Return the plan for approval. Do not edit files or start implementation.
