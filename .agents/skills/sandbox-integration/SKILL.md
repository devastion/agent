---
name: sandbox-integration
description: Integrate workspace operations with Agent’s macOS sandbox, approvals and redaction. Use when a tool runs commands, reads or writes files, or needs approval.
---

Trace the main and child paths through `extensions/sandbox/index.ts`, runtime and worker. Use the injected shell or file adapter when active. Preserve per-invocation network approval, denied paths and failure without an approver. Keep previews masked and avoid logging payloads.

For file replacement, verify cancellation before commit and preservation of existing content on failure. Exercise policy tests and the built CLI on macOS with `vp test run tests/sandbox`. Use disposable directories and synthetic markers. The tests need `rg` and `fd`. With Nix, run them in the development shell, because the sandbox can read `/nix/store` but may not resolve profile symlinks under `/etc/profiles`.
