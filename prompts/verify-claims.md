---
description: Independently validate implementation claims against acceptance criteria.
argument-hint: '[claims, criteria, or plan]'
---

Verify: ${@:-the implementation against the agreed requirements}

Recover the acceptance criteria from the original request or approved plan. Treat completion reports as claims to check. Identify the revision and working tree under test. Inspect the implementation and make sure the checks would detect a violation of each criterion.

Run the relevant checks yourself, including a boundary or negative case where useful. Do not repair the implementation or change expected results. Report each criterion as passed, failed, or unverified with the command, exit status, and decisive output or observation. Distinguish environmental blockers from defects and give the next check for any evidence gaps.
