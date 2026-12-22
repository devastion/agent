---
name: agent-evaluation
description: Build reproducible benchmarks and regression checks for agents. Use when comparing prompts, models, tools or agent versions.
---

Define success in observable terms before reading candidate responses. Include normal tasks, edge cases, and cases where the agent should refrain from an action. Record fixture state, model settings, available tools, and run budgets. Reset mutable state between attempts.

Score the resulting state and important execution constraints separately. Review a sample of automated judgments against a human rubric. Repeat variable cases and report trial counts, cost, and latency with success rates.

For paired binary results, run `node scripts/compare.mjs baseline.json candidate.json` relative to this skill. If `node` is not on `PATH`, compare the two files yourself case by case. Each file maps unique case or trial IDs to booleans, as in [the example](assets/results.json). Inspect regressions individually, even when total passes rise. The comparison requires identical case sets and makes no statistical significance claim.
