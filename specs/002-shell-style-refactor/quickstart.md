# Quickstart: Validate the Shell Style Refactor

Run these from the repository root after the refactor. The script path below is the only file that changes. Each step names its expected result.

## Prerequisites

- `shellcheck` 0.11.0 or later on `PATH` (in the maintainer's environment, `/etc/profiles/per-user/devastion/bin/shellcheck`).
- `bash` on `PATH`, and `git`.
- Nothing else. The harness uses a stub `nix`, so Nix is not needed.

Set `SCRIPT` and `BASE` once:

```bash
SCRIPT=.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh
BASE=$(mktemp)
git show HEAD:$SCRIPT >"$BASE"
chmod +x "$BASE"
```

`HEAD` must still be the pre-refactor commit when this runs.

## 1. Static rules (User Story 1, SC-001, SC-002)

```bash
shellcheck --norc \
  --enable=require-double-brackets,avoid-negated-conditions,avoid-nullary-conditions,check-unassigned-uppercase,deprecate-which,useless-use-of-cat \
  "$SCRIPT"
```

Expected: no output, exit 0. The baseline gives five `SC2292` findings on four lines (two on line 36, one each on 42, 47 and 53).

```bash
awk 'length > 80 { print FILENAME": "FNR": "length }' "$SCRIPT"
grep -n "$(printf '\t')" "$SCRIPT"
grep -n '`' "$SCRIPT"
grep -nw eval "$SCRIPT"
```

Expected: no output from any of the four. The baseline gives two long lines (33 and 43) and no other hits.

## 2. Comments (constitution I)

```bash
vp run test
```

Expected: exit 0. The project comment test does not check `.sh` files, so check them directly. The pattern matches a `#` that starts a line or follows whitespace or `;`, so `'.#agent'` inside the attribute string is not matched. Each command must print only the hashbang (line 1):

```bash
grep -nE '(^|[[:space:];])#' "$SCRIPT"
grep -nE '(^|[[:space:];])#' specs/002-shell-style-refactor/harness/run-cases.sh specs/002-shell-style-refactor/harness/nix
```

## 3. Behavior unchanged (SC-003)

Run the harness once on the baseline and once on the refactored script:

```bash
H=specs/002-shell-style-refactor/harness/run-cases.sh
"$H" "$BASE" /tmp/shell-base
"$H" "$SCRIPT" /tmp/shell-new
diff -rq /tmp/shell-base /tmp/shell-new
```

The harness runs 14 scenarios, each in a scratch repository (or outside one). For each one it records stdout, stderr, exit status, the resulting `nix/package.nix` and any leftover files. Its stub `nix` simulates `nix eval` and `nix build` from environment variables, so a stale hash needs no Nix fetch.

Expected differences, and only these:

| Scenario     | Differs in                                                       | Reason |
| ------------ | ---------------------------------------------------------------- | ------ |
| `no-repo`    | `.stderr`: changed (new FR-013 message)                          | FR-013 |
| `eval-fails` | `.stderr`: the new `cannot read pnpmDeps.hash ...` line is added | FR-013 |

Every other file in every scenario must match: `.stdout`, `.status`, `.package` and `.files`. Also check that `.files` shows no leftover `tmp.*` entries.

Check the diff for the rest of the scenarios:

```bash
diff -rq /tmp/shell-base /tmp/shell-new | grep -vE 'no-repo|eval-fails'
```

Expected: no output.

## 4. FR-013 setup failures not covered by the harness

These two cases need a real filesystem failure, so they stay manual.

```bash
R=$(mktemp -d); mkdir -p "$R/nix" "$R/bin"; cp "$SCRIPT" "$R/pdh.sh"
echo '  hash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";' >"$R/nix/package.nix"
git -C "$R" init -q
(cd "$R" && TMPDIR=/nonexistent ./pdh.sh; echo "status=$?")
```

Expected: a new message such as `cannot create a temporary build log` on stderr, `status=1`, and `nix/package.nix` unchanged.

For the `sed -i` step, make `nix/` read-only (`chmod 555 "$R/nix"`) and run a stale-hash case. Expected: a new `cannot rewrite nix/package.nix` message, a non-zero status, and the file unchanged.

Clean up with `rm -rf "$R"`.

## 5. Real run (optional, needs Nix)

```bash
"$SCRIPT" --check
```

Expected on a current tree: `pnpmDeps.hash is current: sha256-...`, exit 0. This builds `.#agent.pnpmDeps` and can take a long time the first time.

## What counts as done

- Step 1 has no output and exit 0.
- Step 2 passes.
- Step 3 shows only the two expected differences.
- Step 4 shows the new messages and an unchanged `nix/package.nix`.

Step 5 is optional, because it needs a Nix build.
