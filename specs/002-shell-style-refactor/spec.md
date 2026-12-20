# Feature Specification: Shell Style Refactor

**Feature Branch**: `spec/002-shell-style-refactor`

**Created**: 2026-12-20

**Status**: Draft

**Input**: User description: "Use https://github.com/ohmyzsh/ohmyzsh/wiki/Code-Style-Guide and refactor"

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Maintainer reads a script that follows one published style (Priority: P1)

The maintainer opens the project's only project-owned shell script, the pnpm dependency hash helper used by the `nix-package-hash` skill, and finds it written to the Oh My Zsh Code Style Guide. Constants are named and declared in one place, repeated failure handling is defined once, long lines and pipelines are wrapped the same way, and names do not shadow system commands. The maintainer can check any line against the guide instead of guessing at a house style.

**Why this priority**: Conforming to the guide is what the user asked for. Without it the feature delivers nothing.

**Independent Test**: Review the script against each guide rule listed in FR-002 to FR-011 and run the shell static analyzer. Every rule passes and the analyzer reports nothing.

**Acceptance Scenarios**:

1. **Given** the refactored script, **When** the maintainer reviews it against the guide's rules on indentation, line length, pipelines, conditionals, naming, constants, functions, return values and command substitution, **Then** no rule is violated.
2. **Given** the refactored script, **When** the maintainer looks for a value used in more than one place (the package file path, the build target, the log file), **Then** it is defined once as a named, read-only constant at the top of the script.
3. **Given** the refactored script, **When** the maintainer looks for the "show the end of the build log, print a message, stop" sequence, **Then** it is defined once and reused.

---

### User Story 2 - Callers see no change in behavior (Priority: P1)

The skill instructions and the `nix-hash-reminder` extension tell the agent to run the script at its current path, with or without `--check`. After the refactor the agent and the maintainer get the same results: the same messages on the same streams, the same exit statuses and the same change to `nix/package.nix`.

**Why this priority**: The script edits a file the Nix build depends on. A refactor that changes its outcomes could leave a wrong hash in the package and break the release build.

**Independent Test**: Run the script before and after the refactor in each scenario under Edge Cases and compare exit status, stdout, stderr and the resulting `nix/package.nix`.

**Acceptance Scenarios**:

1. **Given** the dependency hash is current, **When** the script runs with no arguments or with `--check`, **Then** it prints `pnpmDeps.hash is current: <hash>` on stdout and exits 0.
2. **Given** the dependency hash is stale, **When** the script runs with `--check`, **Then** it prints `pnpmDeps.hash is stale: <old> -> <new>` on stderr, exits 1 and leaves `nix/package.nix` unchanged.
3. **Given** the dependency hash is stale, **When** the script runs with no arguments, **Then** it replaces the one occurrence of the old hash in `nix/package.nix`, rebuilds, prints `pnpmDeps.hash updated: <old> -> <new>` on stdout and exits 0, leaving no backup or temporary files behind.
4. **Given** any argument other than `--check`, **When** the script runs, **Then** it prints the usage line on stderr and exits 2.

---

### Edge Cases

- The build fails for a reason other than a hash mismatch: the end of the build log and the "not a hash problem" message go to stderr, exit 1.
- The build log has a hash mismatch but the specified or got value cannot be read: the end of the log and the "could not read" message go to stderr, exit 1.
- The mismatch is for a different fixed-output hash (for example the pnpm pin): the "not pnpmDeps.hash" message goes to stderr, exit 1, no file change.
- The current hash appears zero times or more than once in `nix/package.nix`: the "expected one" message with the count goes to stderr, exit 1, no file change.
- The rebuild still fails after the rewrite: the end of the log and the "still fails" message go to stderr, exit 1.
- The script is started from a subdirectory of the repository: it still operates on the repository root.
- The script is started outside a Git repository, the temporary log cannot be created, the current hash cannot be read or the file rewrite fails: an informative message goes to stderr and the script exits non-zero without changing `nix/package.nix`.
- The script exits early on any path, including an interrupt: the temporary build log is removed.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The refactor MUST cover only `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`. Spec Kit scripts under `.specify/`, shell snippets in documentation and all non-shell files are out of scope.
- **FR-002**: The script MUST be indented with two spaces and no tabs, with blank lines separating logical blocks.
- **FR-003**: No line in the script MUST exceed 80 characters. Messages longer than that MUST be built so the printed text stays identical to today's (FR-012).
- **FR-004**: A pipeline or `&&`/`||` chain that fits on one line MUST stay on one line. One that does not MUST be split one segment per line, with the operator at the start of each continuation line, indented two spaces.
- **FR-005**: `; then` and `; do` MUST sit on the same line as their `if`, `while` or `for`.
- **FR-006**: Constants and other global values, including the parsed `--check` flag and the temporary log path, MUST be named in upper snake case, declared at the top of the script and made read-only as soon as their value is set.
- **FR-007**: Any function MUST be named in lower snake case and declared as `function name() {` with the brace on the same line. Helper functions MUST start with an underscore. Every variable a function uses that is not a global constant MUST be declared local.
- **FR-008**: Variable names MUST be self-explanatory and MUST NOT shadow command names (the current `file` and `log` do).
- **FR-009**: The repeated sequence that prints the end of the build log, prints a message to stderr and exits with status 1 MUST be defined once and reused.
- **FR-010**: Command substitution MUST use `$(...)`, never backticks. `eval` MUST NOT be used. Where the shell already provides a value in a variable, the script MUST use the variable instead of running a command.
- **FR-011**: Conditionals MUST use `[[ ... ]]` consistently, as in the guide's examples.
- **FR-012**: The script MUST keep its observable behavior: the same path, executable bit and Bash interpreter; the same accepted arguments; the same stdout and stderr message text on every path in User Story 2 and Edge Cases; the same exit statuses; the same edit to `nix/package.nix`; and no leftover temporary or backup files.
- **FR-013**: A setup step that fails today without a message of its own (locating the repository root, creating the temporary log, reading the current hash, rewriting the package file) MUST print an informative message to stderr and exit with status 1 before `nix/package.nix` is changed.
- **FR-014**: The script MUST contain no comments other than the hashbang (constitution principle I). This overrides the guide's advice to comment names that are not self-explanatory.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 0 lines in the script are longer than 80 characters and 0 lines are indented with tabs.
- **SC-002**: Each of the rules in FR-002 to FR-011 passes a line-by-line review, and the shell static analyzer reports 0 findings for the script.
- **SC-003**: In all 12 scenarios listed under User Story 2 and Edge Cases, exit status, stdout, stderr and the final `nix/package.nix` match the pre-refactor script, except for the new messages required by FR-013.
- **SC-004**: The project's comment check, check, test and unused-code commands pass with no new failures.
- **SC-005**: The skill instructions and the `nix-hash-reminder` message need 0 edits to keep working.

## Assumptions

- The user chose the scope: only the project-owned script. The 11 Spec Kit scripts under `.specify/` are owned by the Spec Kit CLI, and the constitution forbids hand edits to them.
- The script stays a Bash script. The guide applies to Bash as well as Zsh (its examples use both), and switching interpreters would change behavior and the hashbang for no gain.
- The project constitution wins where it conflicts with the guide, which currently means no comments.
- The guide's examples write variables as `"${name}"`. It does not state this as a rule, so braces are only required where the shell needs them.
- FR-013's new messages use exit status 1. Today those paths exit with whatever status the failing command returned and print only that command's own output, if any.
- Scenarios that need a stale or different hash can be reproduced by temporarily changing the hash in a scratch copy of the repository. They do not need a dependency change.
- ShellCheck, which is available in the maintainer's environment, is the static analyzer for SC-002. No automated test for the script exists or is added. Constitution principle IV covers extensions, shared modules and `cli.ts`, not skill scripts.
