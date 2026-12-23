---
name: pi-upgrade
description: Upgrade pi, pi-tui or the skills package and repair what the new version breaks. Use when bumping @earendil-works/* or skills in package.json, or when the Vim prompt is unavailable after an upgrade.
---

Keep `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` on the same version. Read the entries in `node_modules/@earendil-works/pi-coding-agent/CHANGELOG.md` between the old and new versions, including changes to the editor, tools, trust and session events.

Compare the private members listed in `extensions/editor/adapter.ts` with `node_modules/@earendil-works/pi-tui/dist/components/editor.js`. Type checks do not cover them. When one is missing, `compatible()` rejects the editor and the Vim prompt turns off with a warning. Update the `Host` type, the check and the caller together.

Check that the pack copy rules in `vite.config.ts` still match pi's docs, themes and export templates. The sandbox worker bundles pi's file tools and treats pi modules as free of side effects, so check that these tools do not start to rely on an import with side effects only, and run `vp test run tests/sandbox`. For the `skills` package, run `vp test run tests/skills/project.test.ts`. Update the `pnpmDeps` hash as described in the `nix-packaging` skill, then run `vp test run tests/vim tests/editor` and `vp run validate`.
