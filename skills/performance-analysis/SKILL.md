---
name: performance-analysis
description: Profile a workload and measure whether a change helps. Use when something is slow or uses too much memory, or before optimizing.
---

Define the workload, metric, and acceptable trade-off before editing. Record versions, input size, concurrency, and cache state. Measure cold start separately from steady state and verify that each run performs equivalent work.

Use a profile or trace to isolate the dominant cost. Estimate how much total time removing it could save. Test one change against the same baseline, interleaving runs to limit drift. See [measurement pitfalls](references/measurement.md) for noisy or skewed results.

Report raw sample counts, absolute and relative changes, variability, and any shift in memory or correctness. Treat changes comparable to normal variation as inconclusive.
