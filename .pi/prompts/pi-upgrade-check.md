---
description: Check whether a pi version is safe to upgrade to
argument-hint: "<version>"
---
Check whether this repository can upgrade the pi packages to version `$1`. Do not change `package.json` or install anything.

If no version was given, stop and ask for one.

1. Read the current versions of `@earendil-works/pi-coding-agent`, `@earendil-works/pi-schema` and `@earendil-works/pi-tui` in `package.json`. All three must move together.
2. Check that `$1` exists for all three with `vp pm view <package>@$1 version`.
3. Create a temporary directory, `cd` into it, run `vp pm pack @earendil-works/pi-coding-agent@$1` there, and extract the tarball in that directory. Do not install it into `node_modules` and do not leave the tarball in the repository.
4. In the extracted package, check that:
   - `dist/cli/setup.js` exists and exports `setupCli`. `cli.ts` fails at startup without it.
   - Every source path that `pack.copy` in `vite.config.ts` reads from pi's `dist/` still matches files.
   - The extension events and result shapes used in `extensions/` and `.pi/extensions/` still exist in `dist/core/extensions/types.d.ts`.
5. Read the pi changelog between the current version and `$1`, and list breaking or behavior changes that affect this repository.

Report a verdict first (safe, safe with changes, or blocked), then each check with its evidence. Remove the temporary directory when done. If the upgrade goes ahead, follow the `agent-cli-release` and `nix-package-hash` skills.
