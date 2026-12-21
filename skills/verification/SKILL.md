---
name: verification
description: Check whether claimed behavior or completion criteria hold using reproducible observations.
---

Convert each claim into an observable result and identify what would falsify it. Match the check to the claim. A type check cannot establish packaging, and a source-level test can miss a stale executable.

Confirm the artifact, version, configuration, and environment under test. Exercise the user-facing path with a positive case and a discriminating negative case where useful. Inspect exit status, skipped checks, and side effects alongside output.

Report each criterion as confirmed, contradicted, or unverified. Include the reproduction command or procedure, expected result, actual evidence, and any limitation. Keep environmental failures separate from product failures.
