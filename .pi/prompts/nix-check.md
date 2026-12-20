---
description: Build the Nix package and report whether the pnpmDeps hash is stale
argument-hint: "[system]"
---
Check that the Nix package builds. Do not edit any file.

1. Pick the system: `$1` if given, otherwise the output of `nix eval --impure --raw --expr builtins.currentSystem`. Then run `nix build .#packages.<system>.agent -L`. Use a timeout of at least 15 minutes.
2. If the build fails with `hash mismatch in fixed-output derivation`, report the `specified:` and `got:` values and name the hash it belongs to: `pnpmDeps.hash` in `nix/package.nix`, or a target hash in `nix/pnpm-13.nix`.
3. If it fails in `buildPhase` or `checkPhase`, report the failing command and the last relevant lines of output. That is a build or test failure, not a hash problem.
4. If a source file is missing in the sandbox, name the file and say it must be added to `src` in `nix/package.nix`.
5. If the build succeeds and the system matches this machine, run `./result/bin/agent --version` and compare it with `version` in `package.json`.

Report the outcome first, then the evidence. If the requested system cannot be built on this machine, say so and do not report it as verified. Follow the `nix-package-hash` skill for fixes, and only apply one if asked.
