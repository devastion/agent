---
description: Find comments in project-owned files (constitution principle I)
argument-hint: "[path]"
---
Audit project-owned files for comments. Do not edit any file.

Run `vp test run .pi/tests/project-comments.test.ts`. It applies the same rules as `.pi/extensions/no-comments.ts` to TypeScript, JavaScript, YAML and Nix files, and exempts `dist/`, `node_modules/`, `.specify/`, `.pi/prompts/` and lockfiles.

Limit the report to `${1:-the whole repository}`.

For each violation, report `path:line` and the comment text, grouped by file. For each one, suggest how to carry the intent without a comment: a clearer name, a type, a test, a `README.md` note or a commit message. Directives such as `// @ts-expect-error` or `// oxlint-disable` are comments too; suggest the type or config fix instead.

Also list files with comment-capable syntax that the test does not check, such as shell scripts or Markdown with HTML comments outside `.specify/` and `.pi/prompts/`. Mark them as outside the automated check rather than as violations.
