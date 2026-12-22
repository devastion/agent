---
name: nix-packaging
description: Change Agent flake packaging, Home Manager options, wrappers and pnpm dependency hashes. Use when editing nix/, flake.nix or dependencies.
---

Follow a setting from `nix/extension-options.nix` through `nix/hm-module.nix` and `nix/package.nix` into the runtime schema. Compare default and overridden packages. Keep credentials out of derivations and use runtime environment variables for authentication.

Check the source fileset and ensure new assets reach the install check. For dependency changes, run `nix build .#agent.pnpmDeps --rebuild --no-link` and copy the reported hash to `pnpmDeps`. Without `--rebuild`, Nix can reuse a cached result and hide a stale hash. Run `nix build .#agent --no-link` with all intended files included. Run native sandbox tests outside the Nix builder.
