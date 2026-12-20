---
name: agent-cli-release
description: Prepare a release of the agent CLI, covering the version bump, build, checks, Nix package and npm tarball. Use when bumping the version in package.json, upgrading the pinned pi packages, or checking that dist/cli.mjs and the Nix package are ready to publish.
---

# Agent CLI release

The CLI ships two ways: the npm package `@devastion/agent` (`files: ["dist"]`, bin `dist/cli.mjs`) and the Nix flake. Both read the version from `package.json`. `nix/package.nix` imports it, so there is no second version to update.

There is no release automation. CI (`.github/workflows/ci.yml`) runs only on manual dispatch, and there are no tags yet. Prepare and verify locally. The user publishes, tags and pushes.

## Steps

1. Bump `version` in `package.json` with semantic versioning. Ask if the level is unclear.
2. When upgrading pi, keep `@earendil-works/pi-coding-agent`, `pi-schema` and `pi-tui` at the same exact version. Read the pi changelog for the range. `cli.ts` depends on `cli/setup.js` exporting `setupCli`, and `vite.config.ts` copies theme, asset and export-html files from the pi `dist/`. Check that those paths still exist in the new version.
3. Run `vp install`. If the lockfile changed, follow the `nix-package-hash` skill.
4. Run `vp run check`, `vp run knip` and `vp run test`. `test` builds `dist/cli.mjs` first. `tests/cli.test.ts` checks `--version` against `package.json` and `--help` for `agent [options]`.
5. Smoke-test the build: `vp node dist/cli.mjs --version` and `vp node dist/cli.mjs --help`.
6. Check the tarball with `vp pm pack --dry-run`. It should contain `dist/` and `package.json` only, with the copied pi theme and export-html files under `dist/`.
7. Run `nix build .#agent -L`, then `./result/bin/agent --version`.

## Limits

- Do not publish, tag or push. Publishing (`vp pm publish`) and `git tag` require an explicit request. Pushing is never done by the agent.
- Commit only when asked. Use a subject such as `Release 0.2.0`.
- Never edit `dist/`. Fix the source and rebuild.
- Report any step that was skipped or that only ran on one platform.
