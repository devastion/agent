---
name: codebase-exploration
description: Trace how repository code works, from entry point to result. Use when code is unfamiliar or you need to find where behavior lives.
---

Start with the exact command, error text, flag, or public symbol. Locate its registration and follow the active implementation through configuration and dependency injection. Check package entry points and build rules when source and runtime paths differ.

Trace one representative input to its observable output. Follow the first relevant error branch and identify ownership of state and cleanup. Use callers and tests to check the contract, including overrides that replace the default behavior.

Return a short reading order with paths, symbols, and what each establishes. Mark behavior inferred from inspection separately from behavior observed during execution.
