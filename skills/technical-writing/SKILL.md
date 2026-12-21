---
name: technical-writing
description: Write or update engineering guides, specifications, runbooks, and architecture decision records for a specific audience.
---

Identify the reader and the action or decision the document supports. Check actual flags, paths, defaults, prerequisites, and failure messages against the implementation. Follow the project’s existing terminology.

For a guide, lead with a working example and its expected result. For a runbook, include detection, safe stopping conditions, and recovery. For a design decision, adapt [the decision record](assets/decision.md) to preserve rationale and consequences.

Validate examples in a clean environment where possible. Distinguish planned behavior from shipped behavior. Remove duplicated details when a stable link to the authoritative definition is clearer.
