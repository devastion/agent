---
name: infrastructure-design
description: Design reproducible infrastructure and deployments. Use when changing environments, infrastructure as code, secrets or rollout order.
---

Inventory environments, resource owners, state stores, and external dependencies. Separate build inputs from runtime configuration and secret references. Decide which values must be pinned and which must vary by deployment.

Model resource dependencies, identity boundaries, and the order in which services become ready. Examine the effect of replacing a stateful resource, rotating credentials, or losing a dependency. Identify what a rollback can restore and what needs independent recovery.

Use a non-mutating evaluation or plan to inspect the proposed differences when available. Highlight replacements, downtime, persistent data changes, and drift. Define how a second application should demonstrate convergence.
