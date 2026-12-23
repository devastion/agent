---
name: agent-packaging
description: Update Agent's npm and Nix builds when changing pi, pnpm, worker dependencies or shipped resources. Use for distribution layout and installed-runtime problems.
---

The npm package and the Nix package ship the same `dist/` layout, which `vp pack` builds from `vite.config.ts`. The Nix build adds pruning, asset sharing and install probes. Change the layout in one place, then check both distributions.

## Layout

- `vite.config.ts` has two pack entries. `cli` bundles only `@opentelemetry/*` and resolves other dependencies at runtime. `sandbox-worker` bundles everything except `node:` built-ins and copies `photon_rs_bg.wasm` next to `dist/sandbox-worker.mjs`.
- Copied resources: `skills/` to `dist/skills`, `prompts/*.md` to `dist/prompts`, `agents/*.md` to `dist/roles`, and `package.json` to `dist/pi` (it carries `piConfig`). Pi's README, CHANGELOG, docs, examples, themes, interactive assets and export-html templates go under `dist/pi`.
- `cli.ts` sets `PI_PACKAGE_DIR` to `dist/pi` before importing pi. It also imports pi's internal `cli/setup.js`, so check that path when you upgrade pi.
- npm ships only `dist` (`files`). `prepack` runs `vp run build`.

## Nix

- `nix/unwrapped.nix` builds from an explicit source fileset. Add new source directories or files that the build reads.
- Its `pnpmDeps` hash must change whenever `pnpm-lock.yaml`, `pnpm-workspace.yaml` or a workspace `package.json` changes. Set it to `lib.fakeHash`, build, and copy the reported hash.
- The install phase prunes to production dependencies, removes workspace links, keeps only the host's native prebuilds, patches the Linux clipboard helper and replaces identical copies of pi assets with symlinks (`shareAsset` compares them first). The install check probes the worker and the WASM file and checks for shipped prompts, roles, skills and pi docs. Extend the probes when you ship a new kind of resource.
- `nix/package.nix` wraps Node 26. It prepends `ripgrep` and `fd` to `PATH`, appends `git`, sets `AGENT_BUNDLED_EXTENSIONS` and runs `--help` as an install check.
- `nix/pnpm.nix` fetches the pnpm executable for the version in `devEngines.packageManager.version`. `nix/pnpm-targets.nix` holds one hash per system and also defines the flake's systems. Changing the pnpm version means updating all three hashes.

## Upgrading pi

Pin `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` to the same exact version. Confirm that the asset paths copied in `vite.config.ts` still exist, that `setupCli` still exists, and that the worker still bundles. Then update the `pnpmDeps` hash.

## Checks

```sh
vp run build
node dist/cli.mjs --help
node dist/sandbox-worker.mjs --probe
npm pack --dry-run
nix build .#agent
nix flake check
```

Building another system's package needs a builder for that platform. Say which targets you did not build.
