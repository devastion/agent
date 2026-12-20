---
name: nix-package-hash
description: Update the Nix package after dependency or source-layout changes, including the pnpmDeps hash in nix/package.nix and its source fileset. Use when package.json, pnpm-lock.yaml or pnpm-workspace.yaml change, or when nix build reports a hash mismatch.
---

# Nix package hash

`nix/package.nix` builds the CLI from a fixed-output pnpm store. Its `pnpmDeps.hash` covers the resolved dependencies, so any change to `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` that changes what pnpm fetches makes the hash stale. `.pi/extensions/nix-hash-reminder.ts` warns at the end of a run when `package.json` or `pnpm-lock.yaml` changed.

## Update the hash

The fastest route is `.pi/skills/nix-package-hash/scripts/pnpm-deps-hash.sh`. It reads the current hash, builds `.#agent.pnpmDeps`, and rewrites `pnpmDeps.hash` only when the mismatch is for that hash. Run it with `--check` to report staleness without editing. It exits non-zero for other failures and for a mismatch on a different hash, such as the pnpm pin. The steps below are the manual equivalent.

1. Change `package.json` or `pnpm-workspace.yaml`, then run `vp install`. Do not edit `pnpm-lock.yaml` by hand; `generated-guard` blocks it.
2. Run `nix build .#agent -L`.
3. If it fails with `hash mismatch in fixed-output derivation`, copy the `got:` value into `hash` under `pnpmDeps` in `nix/package.nix`. Change nothing else in that block. Leave `fetcherVersion` as it is unless the fetcher's documentation for the new nixpkgs says otherwise; a fetcher change needs a new hash too.
4. Run `nix build .#agent -L` again. It must succeed. The build runs `vp pack` and, because `doCheck = true`, `vp test run`. A test failure here is a real failure, not a hash problem.

Never guess a hash or use `lib.fakeHash` in a committed change. Leave `result` (the build symlink) out of commits; `.gitignore` already ignores it.

## Source fileset

`src` in `nix/package.nix` is an explicit `lib.fileset.unions` list. When a new top-level file or directory is needed to build or test, such as a new config file read by `vite.config.ts`, add it to that list. Otherwise `nix build` fails even though `vp run test` passes locally. Paths not in the list, such as `README.md`, do not affect the build.

## pnpm itself

`nix/pnpm-13.nix` pins the native pnpm binary with one hash per system. Change it only when `devEngines.packageManager.version` in `package.json` changes. Update `version`, then each target `hash` from the `got:` value on that platform. Report any system you could not build as unverified.

## Scope

- Evaluate or build only. Do not run `nix profile install`, `home-manager switch` or `darwin-rebuild`.
- `flake.lock` is generated. Change it with `nix flake lock` or `nix flake update`, and only on request.
- Format Nix changes with `nix fmt`. Constitution principle I bans comments in Nix files too.
