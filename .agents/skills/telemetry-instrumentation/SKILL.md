---
name: telemetry-instrumentation
description: Measure Agent operations and test usage accounting, OTLP privacy and trace parentage. Use when adding metrics, traces or usage records.
---

Map Pi events in `extensions/telemetry` and keep SDK operations in `telemetry/src`. Pair starts with exactly one finish, including cancellation, and link delegated runs to the correct tool ID. Record local child usage once through the parent independently of OTLP.

Use bounded attributes. Keep prompts, paths, credentials, IDs and error text out of exported data. Decode local fixture exports with `tests/telemetry/otlp.ts`. Check disabled export, collector failure and shutdown flush against the same CLI output.
