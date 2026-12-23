---
description: Systematically assess architecture, security, performance, and reliability.
argument-hint: '[system, component, or risk]'
---

Audit: ${@:-the project, starting with its main execution paths}

Define the scope and exclusions. Map dependencies, trust boundaries, and critical data flows. Keep the assessment read-only and use existing evidence or safe local checks.

- Architecture: trace ownership, coupling, and changes that must stay in sync.
- Security: check input validation, authorization, and handling of sensitive data.
- Performance: identify repeated or unbounded work and distinguish measurements from hypotheses.
- Reliability: follow failures through timeouts, retries, cleanup, and recovery.

Rank findings by impact and likelihood. For each, cite `path:line`, explain the failure scenario, and propose a mitigation and a way to verify it. Note coverage gaps and uncertain conclusions.

When findings have actionable fixes, end with `### Next steps` followed immediately by up to eight bullets in priority order. Give one independently selectable fix per bullet, each on one line under 240 characters. Omit the section when no action remains.
