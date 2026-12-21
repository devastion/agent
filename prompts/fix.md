---
description: Diagnose root causes, implement corrective changes, and verify regression coverage.
argument-hint: '[symptom, failure, or reproduction]'
---

Fix: ${@:-the reported failure in this conversation}

Establish expected and actual behavior. Reproduce the failure with the smallest relevant input and trace it to the first incorrect state. Test competing explanations before changing code. If evidence is insufficient, ask for the missing reproduction details.

Capture the failure in a regression test and confirm it fails for the expected reason. Fix the cause without weakening the assertion. Rerun the same test and check nearby behavior. If automation is impractical, document a repeatable before-and-after check instead.

Report the cause, correction, and verification results. Call out anything you could not reproduce or verify.
