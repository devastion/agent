---
name: speckit-feature-workflow
description: Run a feature through Spec Kit in this repository, from /speckit.specify to /speckit.implement, including hooks, branches and commits. Use when starting a spec-driven feature, picking the next /speckit command, or fixing Spec Kit state.
---

# Spec Kit feature workflow

Spec Kit 1.5.1 with the `pi` integration (`.specify/init-options.json`). The constitution in `.specify/memory/constitution.md` overrides `AGENTS.md`, specs and plans. Every plan must pass its Constitution Check.

## Stage order

1. `/speckit.constitution`: only to amend principles. It bumps the version and writes a Sync Impact Report.
2. `/speckit.specify <description>`: the `before_specify` hook `/speckit.git.feature` is mandatory and creates the branch `spec/NNN-slug` (`.specify/extensions/git/git-config.yml`). It writes `specs/NNN-slug/spec.md` and points `.specify/feature.json` at it.
3. `/speckit.clarify`: optional. Use it when the spec has open `[NEEDS CLARIFICATION]` markers. It asks up to five questions.
4. `/speckit.plan`: writes `plan.md` and design artifacts.
5. `/speckit.checklist`: optional requirement checklists.
6. `/speckit.tasks`: writes `tasks.md`.
7. `/speckit.analyze`: read-only consistency check across spec, plan and tasks. Fix what it reports before implementing.
8. `/speckit.implement`: works through `tasks.md` and checks off tasks.
9. `/speckit.converge`: run after implement when work remains. It appends unbuilt work to `tasks.md`. Then run `/speckit.implement` again.

The footer from `speckit-status` shows the current feature, whether spec and plan exist, and task progress (`tasks 3/10`). Use it to choose the next stage.

## Hooks

`.pi/extensions/speckit-hooks.ts` reads `.specify/extensions.yml`. It runs mandatory `before_*` hooks as steps ahead of the command and runs non-optional `after_*` hooks after it. It asks about optional `before_*` hooks before the command runs, and about optional `after_*` hooks once the run settles. Hooks with a `condition` are skipped with a notice. If a step fails, later steps do not run.

The optional hooks here are `/speckit.agent-context.update`, which refreshes the `SPECKIT` block in `AGENTS.md`, and `/speckit.git.commit`.

## Commits

`auto_commit` is `false` for every event in `git-config.yml`, so `/speckit.git.commit` does nothing unless the user turns an event on. Commit only when the user asks, with the repository subject style. Never push. `/speckit.git.remote` only reads the remote.

## Files

- Edit freely: `specs/**`, `.specify/memory/`, `.specify/feature.json`, `.specify/extensions.yml`, `.specify/extensions/*/*-config.yml`.
- Do not hand-edit: the rest of `.specify/` and `.pi/prompts/speckit.*.md`. `generated-guard` blocks them. Change them with the `specify` CLI, and only on request.
- `.specify/feature.json` is per-checkout and gitignored. If it points at a missing directory, set `feature_directory` to the right `specs/NNN-slug` path.

## Before merge

Implementation follows the constitution: no comments, strict TypeScript, tests in `vite-plus/test`, named errors. Then run `vp run check`, `vp run test` and `vp run knip`. If dependencies changed, use the `nix-package-hash` skill.
