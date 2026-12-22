---
name: security-review
description: Check trust boundaries, permissions, secrets and dependency changes. Use when code handles untrusted input, access control, credentials or new dependencies.
---

Define the protected data, permitted callers, and resources each operation is allowed to affect. Follow inputs across process, storage, and network boundaries. Check where identity is established and whether authorization is enforced at the point of use.

Review default permissions, failure behavior, data retention, and redaction in logs and diagnostics. For dependency changes, confirm the resolved version, provenance, and relevance of published advisories to the deployed configuration.

Use synthetic data and isolated defensive tests. Prioritize improvements by exposure and impact. Document the affected boundary, supporting evidence, recommended control, and how to confirm permitted behavior still works.
