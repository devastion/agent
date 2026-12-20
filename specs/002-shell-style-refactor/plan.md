# Implementation Plan: Shell Style Refactor

**Branch**: `spec/002-shell-style-refactor` | **Date**: 2026-12-20 | **Spec**: [spec.md](./spec.md)

## Summary

Refactor `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh` (67 lines) to the Oh My Zsh Code Style Guide, keeping its Bash interpreter, arguments, messages, exit statuses and edits to `nix/package.nix` unchanged. The changes are: named read-only constants at the top, 80-column lines, three private helpers that remove repeated failure handling, `[[ ]]` tests, and an informative message for each setup step that currently fails silently (FR-013). The research note ([research.md](./research.md)) maps each guide rule to the baseline lines it changes. Behavior is checked by a before/after harness ([quickstart.md](./quickstart.md)), because a real hash mismatch needs a Nix fetch.

## Technical Context

**Language/Version**: Bash, resolved by `#!/usr/bin/env bash` (GNU Bash 5.3.20 in the maintainer's environment). The refactor uses only `local`, functions, `[[ ]]` and `set -euo pipefail`, all available in Bash 3.2, but 3.2 is not tested.
**Primary Dependencies**: `nix` (on `PATH` when the skill runs), `git`, `sed`, `tail`, `grep`, `mktemp`. No new dependency.
**Storage**: `nix/package.nix` (one `hash` attribute, edited in place) and one temporary build log removed on exit. See [data-model.md](./data-model.md).
**Testing**: No `vite-plus/test` test for skill scripts (constitution IV covers `extensions/`, shared modules and `cli.ts`). Verification uses ShellCheck (0 findings), line and tab checks, and the before/after harness in `harness/`.
**Target Platform**: macOS (Apple Silicon) and Linux, through the dev shell from `flake.nix`.
**Project Type**: Single project. Project-local skill script run by the agent and by hand.
**Performance Goals**: N/A. The script runs one `nix eval` and up to two `nix build` calls, which dominate its run time; the refactor adds no process.
**Constraints**: Output, exit status and the `nix/package.nix` edit must not change on any path except the new FR-013 messages (spec FR-012). Source lines at most 80 columns (FR-003). No comments except the hashbang (FR-014, constitution I).
**Scale/Scope**: One script of 67 lines, with 4 ShellCheck findings and 2 lines over 80 columns at baseline.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                  | Check                                                                                                                                                                                                                                                                                                              | Result |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| I. No Code Comments        | The refactored script and the harness files have no comments beyond the hashbang. The project comment test (`.pi/tests/project-comments.test.ts`) does not cover `.sh` files (`.pi/extensions/no-comments.ts` checks TypeScript, YAML and Nix only), so this is verified by a grep in quickstart §2 and by review. | Pass   |
| II. Thin Wrapper Over pi   | No pi code is touched. The skill and `nix-hash-reminder` keep calling the script by path.                                                                                                                                                                                                                          | Pass   |
| III. Strict TypeScript     | Not applicable. No TypeScript changes.                                                                                                                                                                                                                                                                             | N/A    |
| IV. Tested Behavior        | Constitution IV names `extensions/`, shared modules and `cli.ts`, not skill scripts, so no `vite-plus/test` test is required (spec Assumptions). The harness gives the before/after evidence FR-012 needs.                                                                                                         | Pass   |
| V. Simplicity              | No `main` wrapper, no new option or dependency. Three helpers, each used by two or more call sites. The harness is a verification aid under `specs/`, not shipped code. `vp run knip` sees no new file, since it is not TypeScript.                                                                                | Pass   |
| VI. Explicit Errors        | Every setup step that can fail gets an informative message and exit 1 (FR-013). The script never swallows an error: `set -euo pipefail` stays.                                                                                                                                                                     | Pass   |
| VII. Shared Code in `lib/` | Not applicable. The script is used only by the skill, so nothing moves into `lib/`.                                                                                                                                                                                                                                | N/A    |

**Gate result**: pass. No violations, so Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/002-shell-style-refactor/
├── plan.md              # This file
├── research.md          # Phase 0: guide rules mapped to baseline lines, design decisions
├── data-model.md        # Phase 1: no entities; script state only
├── quickstart.md        # Phase 1: validation and before/after comparison
├── harness/
│   ├── run-cases.sh     # runs the script in each scenario and records the results
│   └── nix              # stub nix: simulates eval and build from environment variables
├── checklists/
│   └── requirements.md
├── spec.md
└── tasks.md             # Created by /speckit.tasks, not by this command
```

No `contracts/` directory. The script's interface (arguments, messages, exit statuses) is already fixed by spec FR-012 and User Story 2, and it has no consumer besides the skill and the reminder text. The guide's rule for internal build scripts applies.

### Source Code (repository root)

```text
.pi/skills/nix-package-hash/scripts/
└── pnpm-deps-hash.sh    # the only file this feature changes
```

**Structure Decision**: Change one file in place. The harness lives under the spec directory, because it is evidence for this feature and not shipped code. The skill, the `nix-hash-reminder` message and `nix/package.nix` are not edited.

## Phase 0 output

[research.md](./research.md): no `NEEDS CLARIFICATION` remained after the spec. The decisions are the guide-rule mapping (R1), interpreter (R2), 80-column approach (R3), helpers (R4), setup-failure messages (R5), harness (R6) and ShellCheck options (R7).

## Phase 1 output

- [data-model.md](./data-model.md): no entities.
- [quickstart.md](./quickstart.md): validation commands and the expected before/after differences.
- No `contracts/`: see Project Structure.

## Post-design Constitution Check

Re-checked after Phase 1. The design adds no comments, dependencies, modules or tests that the constitution requires, so the table above still holds.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

No violations.
