---
name: refactoring
description: Restructure or simplify code without changing behavior. Use when moving, splitting, renaming or removing code.
---

Name the maintenance problem and the behavior that must survive. Inspect callers for dependencies on ordering, identity, error types, side effects, timing, and cleanup. Capture representative behavior in characterization tests where coverage is thin.

Separate mechanical movement from changes to control flow. Move related decisions to the component that owns the invariant. Extract a shared abstraction only when callers share the same reason to change.

Run the same inputs before and after each meaningful step. Compare output and externally visible state, including failure paths. Flag discovered behavior changes separately so they can be evaluated on their own merits.
