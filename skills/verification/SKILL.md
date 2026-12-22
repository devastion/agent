---
name: verification
description: Check that a claim or finished change holds, with evidence. Use before reporting work as done or when checking someone's claim.
---

Convert each claim into an observable result and identify what would falsify it. Match the check to the claim. A type check cannot establish packaging, and a source-level test can miss a stale executable.

Confirm the artifact, version, configuration, and environment under test. Exercise the user-facing path with a positive case and a discriminating negative case where useful. Inspect exit status, skipped checks, and side effects alongside output.

Report each criterion as pass, fail or unverified. Include the reproduction command or procedure, expected result, actual evidence, and any limitation. Keep environmental failures separate from product failures.
