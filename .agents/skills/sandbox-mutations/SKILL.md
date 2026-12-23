---
name: sandbox-mutations
description: Change Agent's sandbox file tools, overwrite approvals or checkpoint restore. Use when modifying how file operations are authorized, executed or recovered.
---

A sandboxed file operation passes through the tool registration (`extensions/sandbox/extension.ts`), the runtime queue and approvals (`extensions/sandbox/runtime.ts`), the worker client (`extensions/sandbox/worker/client.ts`), Seatbelt (`extensions/sandbox/seatbelt-process.ts`) and the worker (`extensions/sandbox/worker/main.ts`). Without the sandbox, the same snapshot and restore code runs in-process from `extensions/checkpoints/extension.ts`. Trace both paths before changing either.

## Operation unions

These lists must agree. Update all of them when you add or rename an operation:

- `SandboxFileOperation` and `sandboxFileOperations` in `lib/permissions/sandbox.ts`.
- The `runTool` switch in `extensions/sandbox/worker/main.ts`.
- The `mutation` predicate in `worker/client.ts`, which picks `--prepare-mutation`. It must match the queue predicate in `runtime.ts` `file()` (`edit`, `write` and `restore`).
- `isFileMutationTool` in `lib/files/file-mutation-tools.ts` (`edit`, `write`). Checkpoints, sequential execution and the tester restriction key off it.
- `ApprovalSubject` in `lib/permissions/approval.ts`, its title in `approvals/queue.ts` and YOLO eligibility in `approvals/session-state.ts`. YOLO covers only `command` and `overwrite`. Policy `deny` still wins, and `restore`, `private_file` and `network` always prompt.

## Ordering rules

- The runtime serializes `edit`, `write` and `restore` through one `mutations` promise chain, and `dispose()` waits for it. A failed mutation must not poison the chain.
- The worker writes one byte to fd 3 right before the irreversible step and waits for a `commit` line on stdin. `runSeatbelt` sends it only if the call was not aborted and did not time out (30 s preparation timeout). Any other input fails with "Sandbox mutation stopped before writing." A new mutation path must call `commit()` after every check and immediately before its first write.
- Overwrites are a second pass. A `write` without `expectedVersion` uses `wx`, and on `EEXIST` it returns `overwriteVersion`. The runtime then asks for `overwrite` approval and reruns with that version. Exclusive exports (`exclusive: true`) never take this path.
- `replaceFile` (`worker/replace-file.ts`) compares `dev:ino:ctimeNs:size` before approval and again after commit, and rechecks `realpath`. It keeps mode and owner and refuses hard links. Keep both checks when you change the write path.
- `restoreFile` (`lib/files/file-snapshots.ts`) checks the reviewed digest before and after commit. It rejects snapshots whose digest does not match `[path, mode, bytes]`.

## Checkpoints

- Restoring first saves the displaced current version as a manual checkpoint (`replace()` in `checkpoints/extension.ts`). Keep that order so a restore can be undone.
- `captureFile` refuses links, directories, hard links, `.git`, private paths and files over 2 MiB. `classifyProjectFile` (`lib/files/project-paths.ts`) owns those rules.
- Retention (`checkpoints/snapshot-store.ts`) prunes only automatic checkpoints. It keeps the newest `retention` of them plus the earliest one per file from the last 24 hours. Manual checkpoints are never pruned.

## Checks

```sh
vp run build   # worker tests run dist/sandbox-worker.mjs
vp test run tests/sandbox lib/tests/files tests/checkpoints
```

`tests/sandbox/seatbelt.integration.test.ts` runs only on macOS. Pair every negative Seatbelt assertion with a control that succeeds under a looser profile, so it cannot pass for an unrelated reason.
