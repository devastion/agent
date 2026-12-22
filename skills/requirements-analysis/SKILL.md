---
name: requirements-analysis
description: Turn a vague request into scope and observable acceptance criteria. Use when it is unclear what to build or what counts as done.
---

Start with a concrete user action and its expected outcome. Trace the existing behavior in examples, tests, and documentation. Record where these sources disagree. Distinguish user requirements from current implementation details and proposed solutions.

Try a boundary case and a failure case. For each, describe what the user sees, what state may change, and what must remain intact. Ask only about unresolved choices that materially affect the result. Label any remaining assumptions.

Write acceptance checks in terms an independent reviewer can observe. For example, replace “handle duplicates” with the agreed result of submitting the same input twice, including the final record count and response.
