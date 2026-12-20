# Research: Shell Style Refactor

All Technical Context items were known after reading the script, the guide and the environment. There are no open questions. The decisions below record how each guide rule applies to `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh` (67 lines, Bash, `set -euo pipefail`).

## R1. Style source and how it maps to this script

- **Decision**: Apply the rules from the [Oh My Zsh Code Style Guide](https://github.com/ohmyzsh/ohmyzsh/wiki/Code-Style-Guide) (wiki revision of 2024-12-22) that apply to this script. The baseline at commit `8541ef8` breaks these:

  | Guide rule                                | Baseline                                                                                 | Fix                                                                         |
  | ----------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
  | Max 80 columns                            | line 33 (90), line 43 (101)                                                              | R3 and R4                                                                   |
  | Constants upper case, at top, `readonly`  | `file`, `attr`, `log`, `check_only` are lower case and writable                          | `PACKAGE_FILE`, `PNPM_DEPS_ATTR`, `BUILD_LOG`, `CHECK_ONLY`, all `readonly` |
  | Do not clobber command names              | `file` and `log` are commands                                                            | renamed as above                                                            |
  | Check return values, informative messages | repo root lookup, `mktemp`, `nix eval` and `sed -i` fail with only the tool's own output | R5                                                                          |
  | Small functions with `local` variables    | none; the fail sequence is repeated 3 times                                              | R4                                                                          |
  | `[[ ]]` as in the guide's examples        | five `[ ]` tests on four lines (ShellCheck SC2292 under the maintainer's rc)             | `[[ ]]`                                                                     |

  These already conform and stay as they are: two-space indentation with no tabs, `; then` on the `if` line, `$(...)` with no backticks, and no `eval`. No environment variable can replace a command: `git rev-parse --show-toplevel` has no shell-variable equivalent, and `$PWD` is not the repository root.

- **Rationale**: Only rules the script can break are worth listing, which keeps the review in SC-002 a finite checklist.
- **Alternatives considered**: Following the Google Shell Style Guide that the guide cites as a reference. Rejected because the user named the Oh My Zsh guide. Adding `${var}` braces everywhere (SC2250) was also rejected, because the guide shows braces in its examples but never states them as a rule (spec Assumptions).

## R2. Interpreter

- **Decision**: Keep `#!/usr/bin/env bash` and `set -euo pipefail`.
- **Rationale**: FR-012 requires the same interpreter. The guide's examples use both Bash and Zsh, and the skill and `.pi/extensions/nix-hash-reminder.ts` run the script directly by path.
- **Alternatives considered**: Switching to `#!/usr/bin/env zsh`. Rejected because it changes behavior (word splitting, arrays, `set -o` names), and Zsh is not in the dev shell from `flake.nix`.

## R3. Long lines without changing output

- **Decision**: Add a helper `_fail` that writes `"$*"` to stderr and exits 1. A long message is passed as two arguments, one per source line. The two arguments are joined with a single space, so the printed text is unchanged. The two `sed -n ... | head -n 1` extractions become one helper, `_read_log_hash <label>`. The label is interpolated into the same regular expression as today, which keeps each call within 80 columns. The hash character class stays literal in the helper, because a `/` inside an interpolated constant is hard to read as a sed delimiter. Both GNU and BSD sed accept `/` inside the bracket (checked on the maintainer's machine).
- **Rationale**: FR-003 needs 80-column source, and FR-012 needs identical output. Splitting a message across arguments meets both and needs no here-document. A here-document would add a trailing newline and an extra process. The two extractions differ only by label, so one helper also removes the duplicated regular expression.
- **Alternatives considered**: An embedded newline in the message, which the guide suggests. Rejected because it changes the printed text. `printf` with a split format string, rejected because it is noisier than `"$*"` at three call sites. Wrapping the pipeline one segment per line inside `$(...)` meets FR-004, but each extraction still repeats the regular expression.

## R4. Function layout

- **Decision**: Use three private helpers, all declared as `function _name() {` with `local` variables:
  - `_fail message...`: writes the message to stderr and exits 1.
  - `_fail_with_log message...`: writes `tail -n 40` of `BUILD_LOG` to stderr, then calls `_fail`. This replaces the three repeated blocks (FR-009).
  - `_read_log_hash label`: prints the first `<label>: sha256-...` value found in `BUILD_LOG`.

  The rest of the script stays as straight-line top-level code in today's order. There is no `main` function.

- **Rationale**: The guide asks for small functions where they make the code easier to read and for `local` variables inside them. The three helpers cover all repeated code. A `main` wrapper would add a level of indentation without removing any duplication (constitution V).
- **Alternatives considered**: One helper per outcome (`_report_current`, `_report_stale`). Rejected because each would be called only once. A `nix build` wrapper `_build_pnpm_deps`, rejected because the call already fits on one line and is used twice in the same form, which falls under the rule of extracting at the third use.

## R5. Setup failures (FR-013)

- **Decision**: Assign to a variable and check the status on the same line with `||`, then make the variable `readonly` on a later line:

  | Step         | Baseline (stderr, exit)                                | New message (exit 1)                    |
  | ------------ | ------------------------------------------------------ | --------------------------------------- |
  | repo root    | `fatal: not a git repository`, `cd: null directory`, 1 | `not inside a Git repository`           |
  | `cd` to root | (would fail only after a race)                         | `cannot enter <root>`                   |
  | `mktemp`     | `mktemp: failed to create file ...`, 1                 | `cannot create a temporary build log`   |
  | `nix eval`   | Nix error, 1                                           | `cannot read pnpmDeps.hash from <attr>` |
  | `sed -i`     | `sed: couldn't open temporary file ...`, 4             | `cannot rewrite <file>`                 |

  The tool's own stderr output is still shown before the new message. All of these happen before `nix/package.nix` changes, or, for `sed -i`, leave the file untouched because `sed -i` writes a temporary file and renames it.

- **Rationale**: The guide says to "always check return values and give informative error messages". `readonly NAME=$(cmd)` hides the command's status (ShellCheck SC2155), so assignment and `readonly` have to be separate statements. The baselines above were observed by running the harness on the unchanged script.
- **Alternatives considered**: Relying on `set -e` alone, which is the baseline and gives no context, for example `cd: null directory`. An `ERR` trap that prints one generic message, rejected because it cannot say which step failed.

## R6. Behavior-preservation check

- **Decision**: Use the harness in `harness/`. A stub `nix` on `PATH` simulates `nix eval` and `nix build` from environment variables. Each scenario runs in a scratch Git repository (or outside one) holding only `nix/package.nix` and a copy of the script. The harness records stdout, stderr, exit status, the final `nix/package.nix` and any leftover files, then diffs the results of the baseline script (`git show HEAD:<path>` taken before the refactor is committed) against the refactored one. The cases and the run procedure are in [quickstart.md](./quickstart.md); the harness is `harness/run-cases.sh`.
- **Rationale**: A real hash mismatch needs a dependency change and a full Nix fetch. The script only reads `nix` output and exit codes, so a stub tests every branch in seconds. The harness gave identical results when run twice against the baseline.
- **Alternatives considered**: An automated test in `.pi/tests/`, which the spec rules out (Assumptions). Constitution IV does not require one for skill scripts. A manual real-dependency run, kept only as the optional last step in the quickstart.

## R7. Static analysis

- **Decision**: Run `shellcheck --norc` (0.11.0) with the optional checks the maintainer's `~/.config/shellcheckrc` enables: `require-double-brackets,avoid-negated-conditions,avoid-nullary-conditions,check-unassigned-uppercase,deprecate-which,useless-use-of-cat`. The target is 0 findings (SC-002). The baseline gives 5 findings, all SC2292.
- **Rationale**: `--norc` with explicit `--enable` gives the same result on any machine. Those checks come from the maintainer's own configuration.
- **Alternatives considered**: `--enable=all`, rejected because it would require `${var}` braces everywhere (R1). Adding `shellcheck` to the dev shell in `flake.nix`, rejected because the spec does not ask for it (constitution V). It can be raised separately.
