---
name: testing
description: Design or implement deterministic tests for contracts, edge cases, regressions, and test-driven changes.
---

Identify the behavior that could break and the smallest public boundary that exposes it. Pick inputs that distinguish correct behavior from a plausible defect. Include the boundary just outside the valid range or a failure after partial progress when relevant.

Use the project’s existing fixtures. Control time, randomness, and external state at their sources. Consult [test double selection](references/test-doubles.md) when isolation could hide an integration defect.

For regression work, confirm the test fails for the intended reason before applying the fix when practical. Run it in isolation and with related tests. Check that the assertions would detect an incorrect result even if the implementation changed shape.
