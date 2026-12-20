---
description: 'Task list for the shared library workspace package'
---

# Tasks: Shared library workspace package

**Input**: Design documents from `specs/001-shared-lib-workspace/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/agent-lib.md, quickstart.md

**Tests**: Requested. FR-008 requires direct tests for shared code, and constitution IV requires tested behavior. Write the test first and watch it fail before moving code.

**Organization**: Tasks are grouped by user story so each story can be implemented and verified on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1, US2, US3)

## Path Conventions

Repository root holds `package.json`, `cli.ts`, `extensions/`, `.pi/` and the new workspace package `lib/` (plan.md, Project Structure). Run every command through `vp` (constitution, Technology Constraints). Write no comments in any file (constitution I).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create the package and register it with the workspace and tooling.

- [x] T001 Create `lib/package.json` with exactly the manifest in contracts/agent-lib.md: name per data-model.md `Shared package.name`, `private: true` per `Shared package.private`, `type: "module"` per `Shared package.type`, an `exports` map with only `".": "./src/index.ts"` per `Shared package.exports`, and no `dependencies` key per `Shared package.dependencies`
- [x] T002 [P] Add `packages:` with the single entry `lib` to `pnpm-workspace.yaml`, keeping the existing `allowBuilds`, `catalog`, `overrides` and `permissions` keys unchanged
- [x] T003 [P] Add `"lib"` to the `include` array in `tsconfig.json`
- [x] T004 [P] In `vite.config.ts`, add `'lib/tests/**/*.test.ts'` to `test.include` and `'lib/**/*.ts'` to `test.coverage.include` (research.md R5)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Link the package into `@devastion/agent` and make knip check it. All user stories depend on this.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T005 Run `vp add -D "@devastion/lib@workspace:*"` so `package.json` gets `"@devastion/lib": "workspace:*"` under `devDependencies` and `pnpm-lock.yaml` updates through `vp`. If `vp add` rejects the `workspace:` protocol, add that entry to `devDependencies` in `package.json` by hand and run `vp install` (research.md R1, R7). Never put it under `dependencies`. Never edit `pnpm-lock.yaml` by hand. Depends on T001, T002
- [x] T006 Rewrite `knip.config.ts` to use a `workspaces` map. Key `'.'` keeps the current `entry: ['.pi/extensions/*.ts']` and `ignoreDependencies`. Key `lib` sets `includeEntryExports: true` and `includeSubpathExports: true`, which enforces data-model.md `Shared package` validation rule 1 (research.md R4). Depends on T005

**Checkpoint**: `ls -l node_modules/@devastion/lib` shows a symlink to `lib`. User story work can begin.

---

## Phase 3: User Story 1 - One home for shared code (Priority: P1) 🎯 MVP

**Goal**: The path helpers live in `@devastion/lib`, the three project extensions import them from there, and `.pi/lib/` is gone.

**Independent Test**: `vp run check`, `vp run knip` and `vp run test` all pass. `.pi/tests/extension-wiring.test.ts` passes, and `.pi/lib` does not exist (quickstart.md scenarios 1–3).

### Tests for User Story 1

> Write this test first and confirm it FAILS before T008.

- [x] T007 [US1] Create `lib/tests/path.test.ts` with `vite-plus/test`. It imports `projectPath` and `pathInput` from `@devastion/lib` and asserts every row of the two tables in contracts/agent-lib.md. For the `~` row, use the real `homedir()` from `node:os` as `cwd` instead of `/repo`. Run `vp test run lib/tests/path.test.ts` and confirm it fails because the module does not exist yet

### Implementation for User Story 1

- [x] T008 [US1] Move `.pi/lib/project-path.ts` to `lib/src/path.ts` without changing its contents (FR-003; data-model.md `Shared module`). Run `vp test run lib/tests/path.test.ts` and confirm it passes. Depends on T007
- [x] T009 [P] [US1] In `.pi/extensions/generated-guard.ts`, change the import `'../lib/project-path.ts'` to `'@devastion/lib'`. Depends on T008
- [x] T010 [P] [US1] In `.pi/extensions/no-comments.ts`, change the import `'../lib/project-path.ts'` to `'@devastion/lib'`. Depends on T008
- [x] T011 [P] [US1] In `.pi/extensions/speckit-status.ts`, change the import `'../lib/project-path.ts'` to `'@devastion/lib'`. Depends on T008
- [x] T012 [US1] Remove the now-empty `.pi/lib/` directory. Confirm with `rg -n "lib/project-path" .pi extensions cli.ts tests lib` that every import uses `@devastion/lib` (FR-005, SC-002; quickstart.md scenario 2). Depends on T009, T010, T011
- [x] T013 [US1] Run `vp run check`, `vp run knip`, `vp run test` and `vp test run .pi/tests/extension-wiring.test.ts`. All must pass with no new findings (FR-009, SC-003; quickstart.md scenarios 1 and 3). Depends on T003, T004, T006, T012
- [x] T014 [US1] Probe knip against data-model.md `Shared package` validation rule 1: temporarily append `export const unused = 1;` to `lib/src/path.ts`, run `vp run knip` and confirm it reports `unused`, then remove the line and rerun `vp run knip` clean (FR-012; quickstart.md scenario 4). If knip does not report it, adjust the `lib` workspace entry in `knip.config.ts` until it does. Depends on T013

- [x] T023 [US1] Add `lib/src/fs.ts` (`readTextIfExists`, ENOENT → `undefined`, other errors rethrown) and `lib/tests/fs.test.ts`. Re-export it from `lib/src/index.ts` (plan.md Project Structure; SC-001). Added after the original task list
- [x] T024 [US1] Switch `speckit-status.ts`, `speckit-hooks.ts` and `nix-hash-reminder.ts` to import `readTextIfExists` from `@devastion/lib` in place of their local reads. Depends on T023

**Checkpoint**: User Story 1 is complete and verifiable on its own.

---

## Phase 4: User Story 2 - Shipped CLI stays self-contained (Priority: P2)

**Goal**: The published CLI and the Nix package build and run without the private package.

**Independent Test**: The build output has no reference to `@devastion/lib`. The packed tarball installs and runs `agent --help` in a clean directory, and `nix build .#agent -L` succeeds (quickstart.md scenarios 5–6).

### Implementation for User Story 2

- [x] T015 [US2] Run `vp run build`, then `rg -n "@devastion/lib" dist/`. Confirm there are no matches (FR-007; research.md R1). Do not edit `dist/` by hand
- [x] T016 [US2] Pack the npm tarball into a temporary directory, install it in a fresh empty temporary directory and run `agent --help`, following quickstart.md scenario 5. Confirm there is no `ERR_MODULE_NOT_FOUND` (SC-004). Delete the temporary directories and tarball afterwards. Depends on T015
- [x] T017 [P] [US2] Add `../lib` to the `lib.fileset.unions` list in `nix/package.nix` (research.md R6). Keep the `rm node_modules/@devastion/lib` step in `installPhase` (nix/package.nix:69) after `pnpm prune --prod`
- [x] T018 [US2] Run `nix build .#agent -L`. Only if it reports `hash mismatch in fixed-output derivation`, copy the `got:` value into `pnpmDeps.hash` in `nix/package.nix` and rebuild until it succeeds, following `.pi/skills/nix-package-hash/SKILL.md` (FR-010, SC-005). Run `nix fmt` on `nix/package.nix` if it changed. Do not activate anything or install the result. Depends on T005, T017

**Checkpoint**: User Stories 1 and 2 both work on their own.

---

## Phase 5: User Story 3 - Shared code is reachable from both kinds of extension (Priority: P3)

**Goal**: Shipped extensions in `extensions/` can import the package as well as `.pi/extensions/`.

**Independent Test**: The type check resolves `@devastion/lib` from a file in `extensions/` (quickstart.md scenario 7).

### Implementation for User Story 3

- [x] T019 [US3] Create a temporary probe `extensions/agent-lib-probe.ts` containing `import { projectPath } from '@devastion/lib'; export const probe = projectPath;`. Run `vp run check` and confirm there is no module-resolution error for that import, then delete `extensions/agent-lib-probe.ts` and rerun `vp run check` clean. Do not commit the probe. Depends on T013

**Checkpoint**: All user stories are verified.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Documentation that names the old location (FR-011) and final validation.

- [x] T020 [P] In `README.md`, rewrite the paragraph that starts "Shared helpers live in `.pi/lib/`" (currently line 54). It should say that shared code lives in the private workspace package `lib/` (`@devastion/lib`), with its tests in `lib/tests/`, imported by package subpath and kept out of the published package as a dev dependency. Keep the sentence about updating the Nix `hash` after dependency changes, and make every statement about what the Nix package includes match `nix/package.nix`
- [x] T021 [P] In `.pi/skills/pi-extension-authoring/SKILL.md`, replace the `.pi/lib/*.ts` bullet under "Where code goes" with one for `lib/` (`@devastion/lib`): shared code for both `extensions/` and `.pi/extensions/`, one `exports` subpath per module, tests in `lib/tests/`, and only code that already has an importer
- [x] T022 Run every scenario in `specs/001-shared-lib-workspace/quickstart.md`, then `vp run check`, `vp run knip` and `vp run test` one final time, and record each command and its exit code for the completion report. Depends on T014, T016, T018, T019, T020, T021

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none. T002, T003 and T004 can run in parallel; T001 is independent of them too.
- **Foundational (Phase 2)**: T005 needs T001 and T002. T006 needs T005. Blocks all stories.
- **US1 (Phase 3)**: after Phase 2. T007 → T008 → (T009, T010, T011) → T012 → T013 → T014.
- **US2 (Phase 4)**: after Phase 2. T015 → T016. T017 → T018. It does not depend on US1, but T015 is only meaningful once code exists in `lib/` (after T008).
- **US3 (Phase 5)**: after T013, since it reuses a clean `vp run check`.
- **Polish (Phase 6)**: T020 and T021 can start after T012. T022 runs last.

### User Story Dependencies

- **US1 (P1)**: depends only on Foundational.
- **US2 (P2)**: depends on Foundational. Its checks are stronger once US1 has moved code into `lib/`.
- **US3 (P3)**: depends on US1's clean check (T013).

### Within Each User Story

- T007 must fail before T008.
- Move the module (T008) before switching imports (T009–T011).
- Delete `.pi/lib/` (T012) only after nothing imports it.

### Parallel Opportunities

- Phase 1: T002, T003, T004.
- US1: T009, T010, T011 (three different files).
- US2: T017 alongside T015 and T016.
- Polish: T020 and T021.

---

## Parallel Example: User Story 1

```bash
Task: "Change the import in .pi/extensions/generated-guard.ts to @devastion/lib"
Task: "Change the import in .pi/extensions/no-comments.ts to @devastion/lib"
Task: "Change the import in .pi/extensions/speckit-status.ts to @devastion/lib"
```

## Parallel Example: Setup

```bash
Task: "Add packages: [lib] to pnpm-workspace.yaml"
Task: "Add lib to tsconfig.json include"
Task: "Add lib test and coverage globs to vite.config.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1: Setup (T001–T004).
2. Phase 2: Foundational (T005–T006).
3. Phase 3: US1 (T007–T014).
4. **Stop and validate**: quickstart.md scenarios 1–4.

At this point the package exists and is used, but the Nix build still lacks `lib` in its fileset. Do not merge the MVP alone: US2 (T017–T018) is required before the Nix package builds.

### Incremental Delivery

1. Setup + Foundational → the package is linked.
2. US1 → the helpers move, and the checks are green.
3. US2 → the published CLI and the Nix build are verified.
4. US3 → shipped-extension resolution is verified.
5. Polish → docs updated, full quickstart run.

---

## Notes

- `.pi/extensions/generated-guard.ts` and `.pi/tests/generated-guard.test.ts` already had staged changes before this feature started. Confirm with the owner whether they belong in this feature's commit.
- Commit only when the owner asks (`/speckit.git.commit` or `/commit`).
- `generated-guard` blocks hand edits to `dist/`, `pnpm-lock.yaml` and Spec Kit files. Regenerate them through `vp` and never bypass the guard.
