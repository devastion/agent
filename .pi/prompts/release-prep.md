---
description: Prepare a release of the agent CLI without publishing it
argument-hint: "<version>"
---
Prepare release `$1` of the agent CLI. Follow the `agent-cli-release` skill.

If no version was given, stop and ask for one. If `$1` is not valid semver or is not greater than `version` in `package.json`, stop and report it.

1. Show the current and target version, and ask for confirmation before changing `package.json`. Change only `version`.
2. Run `vp install`, then `vp run check`, `vp run knip` and `vp run test`.
3. Run `vp node dist/cli.mjs --version` and check that it prints `$1`. Run `vp node dist/cli.mjs --help`.
4. Run `vp pm pack --dry-run` and check that the tarball contains only `dist/` and `package.json`, plus any files npm always includes.
5. Run `nix build .#agent -L` with a timeout of at least 15 minutes, then `./result/bin/agent --version`. If the hash is stale, report it and follow the `nix-package-hash` skill.

Stop at the first failure and report it. Do not publish, tag, commit or push. Finish with the changed files, the result of each step and the commands the user would run to publish.
