---
description: Review uncommitted changes against the project constitution
argument-hint: "[focus]"
---
Review the uncommitted changes in this repository. Do not edit any file.

Read `.specify/memory/constitution.md` first. Then read `git --no-pager diff HEAD` and `git status --short`, and read every untracked file that is not ignored. Read the surrounding code before judging a change.

Check each change against:

- I. No comments in project-owned code or config, including directives such as `// @ts-expect-error`.
- II. `cli.ts` stays a thin launcher; new CLI behavior lives in `extensions/` and is registered in `extensions/index.ts`; undocumented pi internals are guarded at runtime.
- III. Strict TypeScript, ESM, `node:` imports, `.ts` extensions, `import type`, no unchecked casts.
- IV. Tests in `vite-plus/test` for every extension and `cli.ts` behavior change, in `tests/` or `.pi/tests/` as appropriate.
- V. No speculative options or abstractions, and no unused exports or dependencies.
- VI. Typed results or named error classes, and no silent `catch`.
- VII. Shared code lives in `lib/` (`@devastion/lib`); UI code is imported from `@devastion/lib/ui`; no new `exports` subpaths in `lib/`.
- Hand edits to generated files (`dist/`, lockfiles, Spec Kit files), and a stale `pnpmDeps` hash if `package.json` or `pnpm-lock.yaml` changed.

Focus: ${@:-all of the above, plus correctness}.

Order findings by severity. Give each one a `path:line`, the evidence and a concrete fix. Mark anything inferred rather than observed. If there are no findings, say so and list what you checked. Do not run `vp run test`; suggest it if a finding needs it.
