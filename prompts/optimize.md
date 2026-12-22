---
description: Measure a slow workload, change one thing and prove the gain.
argument-hint: '[workload, command, or path]'
---

Optimize: ${@:-ask which workload is too slow and what would be fast enough}

Reproduce the workload with realistic input and record a baseline over repeated runs, including the spread. Profile it to find where the time or memory goes. If no cost stands out, say so and stop.

Change one thing at a time, starting with the largest measured cost. Run the tests, then repeat the same measurement. Keep a change only when the gain is larger than the noise and behavior stays the same. Revert your own attempts that did not help.

Report the command, environment, baseline and result, what you changed and what it costs in complexity or memory. Name the next largest cost and anything you could not measure.
