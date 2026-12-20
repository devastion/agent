---
name: vite-plus
description: Configure this workspace’s Vite+ build, checks, coverage and package tasks.
---

Inspect `vite.config.ts` and package scripts before selecting a command. Here `vp run build` packs the CLI and worker. Use `vp run test` for coverage with a fresh build. Import tests from `vite-plus/test`.

When adding an asset, inspect the pack copy rules and the installed path resolved from `import.meta.dirname`. Build before focused CLI tests. Run `vp run check` and `vp run knip` to catch type errors and unused exports. Keep lockfile changes package-manager generated.
