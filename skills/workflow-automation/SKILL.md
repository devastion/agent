---
name: workflow-automation
description: Automate a repeated task with safe retries and resumable steps. Use when writing scripts, CI jobs or scheduled work.
---

Observe a real manual run. Separate deterministic work from judgment calls and name the input, output, and side effect of each step. Choose the simplest existing runner that fits the execution environment.

Design for a second invocation after a crash. Use stable operation identifiers or check existing state before repeating writes. Bound retries to transient errors and reconcile an uncertain outcome before replaying a side effect. Decide how overlapping runs coordinate.

Test an empty input, a successful rerun, and interruption immediately after a write in a disposable fixture. Return actionable exit status and enough progress information to resume without revealing sensitive inputs.
