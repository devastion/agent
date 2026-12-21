---
name: context-engineering
description: Improve context selection, retrieval, isolation, or compression when agents miss evidence or exceed token budgets.
---

Identify what the next decision requires. Inspect the actual assembled context, including instruction precedence, retrieval order, repeated tool output, and truncation. Determine whether the needed fact was absent, stale, buried, or lost during compression.

Reserve room for tool results and the final answer. Preserve constraints, unresolved user choices, exact identifiers, and pointers to primary evidence. Keep untrusted excerpts clearly attributed. Retrieve large details only for the step that consumes them.

Replay a case where an early constraint must survive later noise. Compare correctness, context size, and retrieval cost. Check that unrelated sessions or delegated tasks cannot see private context.
