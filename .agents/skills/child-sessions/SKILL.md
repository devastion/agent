---
name: child-sessions
description: Change Agent's subagent roles, child-session tools, preview workspaces or background writers. Use when modifying delegated execution or its effects on the parent session.
---

Children run in-process through `runChildSession` (`lib/sessions/child-session.ts`), which `runChild` (`extensions/subagents/run-child.ts`) wraps. Read both, plus `childExtensions` in `extensions/register-extensions.ts`, before changing delegated behavior.

## Roles and tools

- `discoverRoles` (`extensions/subagents/roles.ts`) loads directories in this order, and later ones replace earlier ones by name: `subagents.rolesDir` or the shipped roles (`agents/*.md`, built to `dist/roles`), then `<agentDir>/agents`, then, only in trusted workspaces, `.pi/agents` and `.agents/agents`. A duplicate name within one directory disables that role and adds a diagnostic.
- Roles default to read-only tools. `tools` may name only `read`, `grep`, `find`, `ls`, `edit`, `write` and `bash`, and `tester` cannot use `bash`. `canWrite` is computed after filtering.
- `availableRoles` in `extensions/subagents/extension.ts` filters role tools through the parent's `--tools`, `--no-tools`, `--no-builtin-tools`, `defaultTools` and `--exclude-tools` globs.
- `runChildSession` throws if the created session's active tools differ from `role.tools`. Verify the actual tool set of a child with a test or `/doctor`; don't infer it from frontmatter.

## Child registration

- A child gets no extensions, skills, prompts or themes from disk. It gets context files only with `includeContextFiles`, and its settings are copied selectively (`childSettings`).
- Behavior that must also apply inside children is registered in `childExtensions` (`register-extensions.ts`): the sandbox extension, the unsandboxed guard, `trackEdits` and checkpoints. Pass the parent context so approvals, notifications and telemetry reach the parent UI (`parent ?? context`).
- `previewOnly` children get only the scoped sandbox, with no guard, edit tracking or checkpoints.

## Previews and writers

- `createPreviewSandbox` (`extensions/sandbox/runtime.ts`) forces network `deny`, destructive commands `allow`, no extra read paths, no passed environment and repository protection. It also skips user skill paths and Git user files, and remaps denied paths into the preview. Alternatives return diffs only and are never applied.
- Writers (`writers/background-writers.ts`, `writers/clone-and-patch.ts`) work in a clone that includes uncommitted changes. `writerPatch` excludes private paths.
- `applyPatch` runs `git apply --check` before `confirm`. A conflict must never prompt. `confirm` saves checkpoints for the patched paths and asks again if any could not be saved. Call `markEdited` and record `applied` only when the patch actually applied. Declined or conflicting patches leave the parent unchanged.

## Checks

```sh
vp test run tests/subagents
```

Child sessions need a model, so exercise them manually with `node dist/cli.mjs` after `vp run build`. Report which roles and tool sets you observed.
