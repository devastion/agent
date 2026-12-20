---
description: 'Task list for the shell style refactor of pnpm-deps-hash.sh'
---

# Tasks: Shell Style Refactor

**Input**: Design documents from `/specs/002-shell-style-refactor/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: None. The spec rules out a new automated test (spec Assumptions; plan Constitution Check IV). Verification uses the existing harness in `specs/002-shell-style-refactor/harness/` and the checks in `quickstart.md`.

**Organization**: Tasks are grouped by user story. Both stories are P1. Every implementation task edits the same file, `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, so implementation tasks run one at a time.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2)
- `SCRIPT` below means `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`. `BASE` means the baseline copy saved in T001.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Capture the baseline before any edit, so the before/after comparison has something to compare against.

- [x] T001 Save the unchanged script with `git show HEAD:.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh > /tmp/pdh-base.sh && chmod +x /tmp/pdh-base.sh`, then run `specs/002-shell-style-refactor/harness/run-cases.sh /tmp/pdh-base.sh /tmp/shell-base`. Confirm the baseline ShellCheck result of five SC2292 findings on lines 36 (two), 42, 47 and 53 with the command in `specs/002-shell-style-refactor/quickstart.md` §1. Do this while `HEAD` is still the pre-refactor commit.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Named constants and helpers that every later task uses.

**⚠️ CRITICAL**: Finish this phase before any user story task. T004 to T009 refer to the names introduced here.

- [x] T002 In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, declare the constants at the top, right after `set -euo pipefail` (FR-006, FR-008, research R1):
  - `readonly PACKAGE_FILE='nix/package.nix'`, replacing `file`
  - `readonly PNPM_DEPS_ATTR='.#agent.pnpmDeps'`, replacing `attr`

  Rename `check_only` to `CHECK_ONLY`, keep its `case` parsing and usage message unchanged, and add `readonly CHECK_ONLY` right after the `case`. Rename `log` to `BUILD_LOG` and make it `readonly` after `mktemp`, with the `trap 'rm -f "$BUILD_LOG"' EXIT` kept immediately after. Update every reference to the renamed names.

- [x] T003 In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, add three private helpers below the constants (FR-007, research R3 and R4). Declare each as `function _name() {`, use only `local` variables, and add no comments.
  - `_fail`: `echo "$*" >&2; exit 1`
  - `_fail_with_log`: `tail -n 40 "$BUILD_LOG" >&2`, then `_fail "$@"`
  - `_read_log_hash`: takes a label (`specified` or `got`) and prints the first matching hash from `BUILD_LOG`, using the same sed expression as today with the label interpolated, `s/^ *<label>: *\(sha256-[A-Za-z0-9+/=]*\)$/\1/p`, piped to `head -n 1`. Keep the hash character class literal in the helper. Each line must stay within 80 columns.

**Checkpoint**: The script still runs. T001's harness run on the current `SCRIPT` shows no differences from `/tmp/shell-base`, because no call site uses the helpers yet.

---

## Phase 3: User Story 1 - Maintainer reads a script that follows one published style (Priority: P1) 🎯 MVP

**Goal**: The script conforms to every applicable rule of the Oh My Zsh Code Style Guide (FR-002 to FR-011, FR-014).

**Independent Test**: The checks in `specs/002-shell-style-refactor/quickstart.md` §1 print nothing and exit 0. A line-by-line review against the rule table in `research.md` R1 finds no violation.

### Implementation for User Story 1

- [x] T004 [US1] In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, replace the three `tail -n 40 ... >&2; echo ... >&2; exit 1` blocks (non-hash failure, unreadable specified/got, rebuild still fails) with one `_fail_with_log "<same message>"` call each (FR-009). Replace the other `echo ... >&2; exit 1` pairs with `_fail` (other-hash mismatch, stale with `--check`, hash count not 1). Pass the 101-column "mismatch is for ..." message as two arguments on two source lines, split at a space, so `"$*"` prints the identical text (FR-003, research R3). Leave the usage message and its `exit 2` unchanged.
- [x] T005 [US1] In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, replace the two `sed -n ... | head -n 1` assignments with `SPECIFIED_HASH=$(_read_log_hash specified)` and `GOT_HASH=$(_read_log_hash got)` (research R3). Rename `current` to `CURRENT_HASH` and `matches` to `HASH_COUNT`. Make each one `readonly` on its own line after the assignment, never `readonly X=$(...)`, which hides failures (ShellCheck SC2155). Update every reference.
- [x] T006 [US1] In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, convert all five `[ ... ]` tests (on four lines) to `[[ ... ]]` (FR-011). Keep the operators and operands the same as today: `-z`, `!=`, `= true`, and `!= 1`.
- [x] T007 [US1] Do a layout pass over `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh` (FR-002, FR-004, FR-005, FR-010, FR-014). Check two-space indentation with no tabs, a blank line between logical blocks, and `; then` on the `if` line. Keep any pipeline or `&&`/`||` chain on one line if it fits in 80 columns; otherwise split it one segment per line with a leading operator and a two-space indent. There must be no backticks, no `eval` and no comments other than the hashbang.
- [x] T008 [US1] Run the checks in `specs/002-shell-style-refactor/quickstart.md` §1 (ShellCheck with the listed `--enable` set, plus the `awk` 80-column check and the tab, backtick and `eval` greps) on `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`. Fix anything they report until all of them print nothing (SC-001, SC-002).

**Checkpoint**: User Story 1 is done. The harness (`quickstart.md` §3) must still match the baseline in all 14 scenarios, because FR-013 has not been added yet.

---

## Phase 4: User Story 2 - Callers see no change in behavior (Priority: P1)

**Goal**: Arguments, messages, exit statuses and the `nix/package.nix` edit stay the same (FR-012). Setup steps that fail without their own message gain one (FR-013).

**Independent Test**: Follow `specs/002-shell-style-refactor/quickstart.md` §3 and §4. The harness diff shows only the `no-repo` and `eval-fails` stderr differences, and the manual `mktemp` and `sed -i` cases print the new messages and leave `nix/package.nix` unchanged.

### Implementation for User Story 2

- [x] T009 [US2] In `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`, add a failure check to each setup step using `VAR=$(cmd) || _fail "..."` (or `cmd || _fail "..."`), followed by `readonly VAR` on a separate line. Use the messages from `research.md` R5 (FR-013). The steps are:
  - Repository root: `REPO_ROOT=$(git rev-parse --show-toplevel)`, message `not inside a Git repository`.
  - `cd "$REPO_ROOT"`, message `cannot enter <root>`.
  - `mktemp`, message `cannot create a temporary build log`.
  - `nix eval --raw "$PNPM_DEPS_ATTR.outputHash"`, message `cannot read pnpmDeps.hash from <attr>`.
  - `sed -i.bak ... "$PACKAGE_FILE"`, message `cannot rewrite <file>`.

  The `trap` must be set before anything can fail after `mktemp`. Keep `rm -f "$PACKAGE_FILE.bak"` after a successful rewrite. Every line stays within 80 columns.

- [x] T010 [P] [US2] Run `specs/002-shell-style-refactor/harness/run-cases.sh .pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh /tmp/shell-new` and `diff -rq /tmp/shell-base /tmp/shell-new`. Only `no-repo.stderr` and `eval-fails.stderr` may differ, and each must end with the new message from T009. In every scenario, `.stdout`, `.status`, `.package` and `.files` must match, with no leftover `tmp.*` or `.bak` files (SC-003).
- [x] T011 [P] [US2] Run the two manual FR-013 cases in `specs/002-shell-style-refactor/quickstart.md` §4 (`TMPDIR=/nonexistent`, and read-only `nix/`) against `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`. Each must print its new message to stderr, exit non-zero and leave `nix/package.nix` unchanged.
- [x] T012 [P] [US2] Confirm the callers need no edits (SC-005). The script path in `.pi/skills/nix-package-hash/SKILL.md` and in `.pi/extensions/nix-hash-reminder.ts` must still resolve. The mode must still be executable: `git ls-files -s .pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh` shows `100755`. The hashbang must still be `#!/usr/bin/env bash`.

**Checkpoint**: Both user stories are done and verified.

---

## Phase 5: Polish & Cross-Cutting Concerns

**Purpose**: Run the project checks and the optional real run.

- [x] T013 Run `vp run check`, `vp run test` and `vp run knip` from the repository root. All must pass with no new failures. The project comment test does not cover `.sh` files, so also run the comment grep in `specs/002-shell-style-refactor/quickstart.md` §2 on `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh` and `specs/002-shell-style-refactor/harness/` (SC-004, constitution I and V).
- [x] T014 Optional, needs Nix: run `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh --check` on the current tree (`quickstart.md` §5). Expect `pnpmDeps.hash is current: sha256-...` and exit 0. If it is skipped, say so in the hand-off.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies. Must run before any edit to `SCRIPT`.
- **Foundational (Phase 2)**: Depends on T001. Blocks both user stories.
- **User Story 1 (Phase 3)**: Depends on Phase 2.
- **User Story 2 (Phase 4)**: Depends on Phase 2. T009 edits the same file as T004 to T007, so run it after Phase 3 to avoid conflicting edits.
- **Polish (Phase 5)**: Depends on both stories.

### User Story Dependencies

- **US1**: Its checks (`quickstart.md` §1) do not depend on US2.
- **US2**: Its checks (`quickstart.md` §3 and §4) can run after any subset of US1 tasks, because the harness compares the whole script against the baseline. Only its edit, T009, has to come after US1's edits, because they touch the same file.

### Within Each User Story

- US1: T004 → T005 → T006 → T007 → T008. All edit the same file except T008, which only verifies.
- US2: T009 first, then T010, T011 and T012. T010 to T012 only read, and they can run in any order.

### Parallel Opportunities

- T010, T011 and T012 can run in parallel with each other, since they only read the script and write to separate `/tmp` directories or print to the terminal.
- No implementation tasks can run in parallel, because they all edit one file.

---

## Parallel Example: User Story 2

```bash
Task: "Run quickstart.md §4 manual FR-013 cases against the script"
Task: "Confirm SKILL.md and nix-hash-reminder.ts references, executable bit and hashbang"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. T001 baseline capture.
2. T002 and T003, constants and helpers.
3. T004 to T008, guide conformance.
4. **Stop and validate**: `quickstart.md` §1 prints nothing, and the harness still matches the baseline in all 14 scenarios.

### Incremental Delivery

1. Setup and Foundational: the script runs unchanged in behavior, with constants and helpers in place.
2. US1: the guide is followed, and behavior is identical.
3. US2: the FR-013 messages are added, and the only differences are the expected ones.
4. Polish: the project checks pass.

---

## Notes

- Do not edit `.specify/` scripts, `SKILL.md`, `nix-hash-reminder.ts` or `nix/package.nix` (spec FR-001).
- Do not add comments anywhere (constitution I). That includes the guide's advice to comment names that are unclear.
- Do not commit until asked.
