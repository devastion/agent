---
name: vite-plus
description: Configure this workspace’s Vite+ build, checks, coverage and package tasks. Use when editing vite.config.ts, package scripts, Git hooks or CI tasks.
---

Inspect `vite.config.ts` and package scripts before selecting a command. Here `vp run build` packs the CLI and worker. Use `vp run test` for coverage with a fresh build. Import tests from `vite-plus/test`.

When adding an asset, inspect the pack copy rules and the installed path resolved from `import.meta.dirname`. Use `vp run focus <path>` for focused tests that launch the CLI; it builds first and skips coverage. Use `vp test run <path>` for focused unit tests that do not need built `dist/` output. Run `vp run check` and `vp run knip` to catch type errors and unused exports, or `vp run validate` for everything the pre-push hook runs. Keep lockfile changes package-manager generated.
