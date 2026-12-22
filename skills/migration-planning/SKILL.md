---
name: migration-planning
description: Plan a staged move of data, interfaces or platforms. Use when old and new versions must run side by side or stored data must change.
---

Inventory producers, consumers, persisted state, and the oldest supported version. Map which old and new combinations can coexist. Find the first change that would make reverting unsafe.

Where possible, introduce compatible readers before changing writers. Plan bounded backfills with checkpoints and a reconciliation query. Specify how updates during the backfill are handled. Define cutover metrics and the condition for retiring the old path.

Use [the cutover worksheet](assets/cutover.md) for a staged rollout. Include a recovery path for data written after cutover and a rehearsal that proves the proposed recovery is possible.
