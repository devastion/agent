---
name: system-design
description: Define components, data ownership, contracts and failure handling. Use when a change adds a component or alters how components interact.
---

Draw the boundary around the requested capability. Identify callers, authoritative state, trust boundaries, and constraints on latency, consistency, or scale. Use measured workloads or label estimates.

Walk a normal request through the design, then replay it with a timeout immediately after a write. Specify who can retry, how duplicate effects are prevented, and how the caller learns the final state. Make ownership of validation, resource lifetime, and error translation explicit.

Compare the proposed boundary with the simplest viable alternative. Document the contract, the main cost of the decision, and the condition that would justify revisiting it.
