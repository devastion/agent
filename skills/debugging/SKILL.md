---
name: debugging
description: Reproduce a defect, isolate its cause and verify the fix. Use when something fails, crashes or behaves unexpectedly.
---

Capture the smallest failing input, execution mode, exact symptom, and expected result. For intermittent failures record frequency and environmental differences. Protect user state with a disposable fixture.

Locate the first point where actual state diverges from expected state. For competing causes, choose a probe that predicts different outcomes. Change one variable at a time and discard explanations contradicted by the result.

When fixing the defect, demonstrate the regression on the baseline, correct the responsible boundary, and repeat the original reproduction. Check a neighboring success case and remove temporary instrumentation. Report any remaining uncertainty if the failure could not be reproduced.
