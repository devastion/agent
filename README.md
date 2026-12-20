# Agent

Personal coding agent CLI built on pi (`@earendil-works/pi-coding-agent`). It runs pi's interactive agent under the name `agent` with its own config directory (`~/.agent/agent`) and bundles extensions from `extensions/`.

## Install

With Nix:

```bash
nix run github:devastion/agent
```

Home Manager:

```nix
{
  imports = [ inputs.agent.homeManagerModules.default ];
  programs.agent.enable = true;
}
```

The flake also exports `packages.<system>.agent` and `overlays.default`. The Nix package puts `ripgrep` and `fd` on the agent's `PATH`.

## Extensions

Add extensions to the `extensions` array in `extensions/index.ts`. They are passed to pi as inline extension factories.

## Development

Requires Node.js 26 and pnpm 12. `nix develop` (or direnv via `.envrc`) provides both.

```bash
vp install        # install dependencies (runs `vp config` via prepare)
vp run build      # bundle cli.ts to dist/cli.mjs
vp run test       # build, then run tests with coverage
vp run check      # format, lint and type check
vp run knip       # find unused files and dependencies
vp run dev        # rebuild on change
```

The CLI tests run the built `dist/cli.mjs`, so build before running `vp test` directly. The pre-commit hook runs `vp check --fix` on staged files.

### Project pi resources

Pi loads these from `.pi/` when the project is trusted. They change how the agent works on this repository, not the shipped CLI:

- `.pi/extensions/generated-guard.ts` blocks hand edits to `dist/`, lockfiles and Spec Kit files.
- `.pi/extensions/no-comments.ts` reports comments the agent writes (constitution principle I). `.pi/tests/project-comments.test.ts` enforces the same rule in `vp run test`.
- `.pi/extensions/nix-hash-reminder.ts` warns when dependencies change during a run, so `nix/package.nix` gets its `hash` updated.
- `.pi/extensions/speckit-status.ts` shows the current Spec Kit feature in the footer and in the system prompt.
- `.pi/extensions/speckit-hooks.ts` runs Spec Kit hooks around `/speckit.*` commands.
- `.pi/skills/pi-extension-authoring/SKILL.md` describes the conventions for changing these files.

Shared code lives in the private workspace package `lib/` (`@devastion/lib`). Modules live in `lib/src/`. `lib/src/index.ts` re-exports them, and consumers import from `@devastion/lib`. The one exception is UI code in `lib/src/ui/`: it has its own `lib/src/ui/index.ts`, is not re-exported from the root, and is imported from `@devastion/lib/ui`. Their tests live in `lib/tests/`. The package is a dev dependency, so `vp pack` inlines the code it uses into `dist/` and the published package does not depend on it. `vp run test` runs all tests. The Nix package includes `lib/`, `.pi/` and `tests/`.

After changing dependencies, update the `hash` in `nix/package.nix`.
