---
name: pi-prompt-template-authoring
description: Add or change project prompt templates in .pi/prompts, the Markdown files that become slash commands. Use when writing a new /command, changing a non-Spec Kit template, or deciding how to change a /speckit.* command.
---

# Pi prompt template authoring

Read `docs/prompt-templates.md` in the pi package (`node_modules/@earendil-works/pi-coding-agent/docs/`, version 1.10.0) before relying on a substitution or frontmatter field.

## Who owns which file

- `.pi/prompts/speckit.*.md` belong to Spec Kit. `generated-guard` blocks hand edits. The core commands come from the `specify` CLI. Extension commands are copies of `.specify/extensions/<name>/commands/*.md`, which are tool-owned as well. To change one, change the Spec Kit config (`.specify/extensions/<name>/<name>-config.yml`, `.specify/extensions.yml`) or reinstall with the `specify` CLI, and ask first.
- Any other `.pi/prompts/*.md` belongs to this project. Write those by hand.

## Format

- The filename is the command: `.pi/prompts/release-check.md` becomes `/release-check`. Use lowercase words joined with hyphens. Do not use the `speckit.` prefix, because `speckit-hooks` intercepts every `/speckit.*` input.
- Frontmatter: `description` (shown in completion) and an optional `argument-hint`, with `<required>` and `[optional]` arguments.
- Substitutions: `$1`, `$@` or `$ARGUMENTS`, `${1:-default}`, `${@:-default}`, `${@:N}`, `${@:N:L}`. Arguments use shell-like quoting.
- Only direct `.md` children of `.pi/prompts/` load. Subdirectories are ignored.
- Defaults are literal text. `${1:-$(cmd)}` does not run `cmd`; ask the agent to run the command in the body instead.
- `speckit-hooks` expands only `$ARGUMENTS` when it runs a template as a hook step. A template that a hook can run must use `$ARGUMENTS`, not `$1` or `$@`.

## Template or something else

- Use a template for a reusable instruction with no code and no supporting files.
- Use a skill in `.pi/skills/<name>/SKILL.md` for reusable know-how that the agent should load on demand.
- Use an extension (see `pi-extension-authoring`) when it needs to block, observe or change events.

## Repository rules

- `vite.config.ts` excludes `.pi/prompts/**` from formatting, so check line wrapping and Markdown yourself.
- `no-comments` checks TypeScript, YAML and Nix files, not Markdown. Still avoid HTML comments in templates: they reach the model as text.
- Project templates affect only work on this repository. The Nix package copies `.pi` into the build, but the shipped CLI does not use it as a prompt source; check before relying on that.
- If a template changes how the agent works here, list it under "Project pi resources" in `README.md`, as the other `.pi` resources are listed.

## Verify

Run `/reload`, type `/` and check that the command appears with its description. Then run it once with and once without arguments, and read the expanded text in the transcript.
