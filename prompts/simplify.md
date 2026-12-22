---
description: Reduce unnecessary complexity, abstractions, and dependencies while preserving behavior.
argument-hint: '[path, component, or change]'
---

Simplify: ${@:-the code changed in this session}

Trace callers and establish the behavior to preserve, including errors, side effects, and public interfaces. Run the relevant tests first. Add characterization tests where a meaningful contract lacks coverage.

Identify a concrete source of complexity. Remove or inline code; moving it between modules is a refactor. Drop redundant branches or pass-through layers only when the simpler version expresses the same rules. Check all consumers before removing a dependency. Keep distinct domain cases separate even when their code looks similar.

Rerun the same checks and inspect the diff for behavior changes. Explain what became simpler and what evidence supports equivalence. If no change is justified, say so and leave the code alone.
