---
name: extension-options
description: Add or change Agent extension settings, defaults or validation. Use when an option must work through AGENT_BUNDLED_EXTENSIONS, Nix or Home Manager.
---

The TypeBox schema `extensionConfig` in `extensions/config.ts` is the single source for option names, types, defaults and descriptions. Every other surface is generated from it or maps it.

## Flow

1. Add or change the field in `extensions/config.ts` with the existing helpers (`toggle`, `path`, `limit`, `cost`, `role`, `model`, `names`). `options()` sets `additionalProperties: false` and `default: {}`, so unknown keys fail.
2. Put cross-field or runtime validation in `readExtensionConfig`, the way it already checks that `memory.databasePath` is absolute and that `router.plan` and `router.build` are set together. Schema errors name `AGENT_BUNDLED_EXTENSIONS` and the failing path.
3. Read the option where the extension is registered, usually `extensions/register-extensions.ts`. `/doctor` lists enabled extensions from `extensionConfig.properties`.
4. Regenerate the schema with `pnpm run update:options`, which writes `nix/extension-options.json`. `vp run check` and the Nix build fail when it is stale.

## Nix mapping

`nix/extension-options.nix` turns the JSON schema into module options. `typeOf` understands `anyOf` with `null`, `enum`, `pattern` and the types `array`, `boolean`, `integer` (requires `minimum` and `maximum`), `number` (positive) and `string`. Extend `typeOf` before using another schema keyword.

Keep these wrapper exceptions in both `extension-options.nix` and `nix/package.nix`:

- `editor.neovimExecutable` is replaced by `editor.neovimPackage`. `package.nix` turns it back into a path.
- `memory.databasePath` must be absolute (`strMatching "/.*"`).
- `skills.groups`, `include` and `exclude` are enums built from `skills/groups.json`.
- `subagents.rolesDir` is a Nix path, which `package.nix` converts to a string.
- `telemetry` passes only `enable` to the JSON. `serviceName` and `otlp.*` become `--set-default OTEL_*` wrapper variables.

Home Manager (`nix/hm-module.nix`) exposes the same options as `programs.agent.extensions`. It overrides the package only when they differ from the defaults. `nix/check-module.nix` asserts that the default and overridden derivations match that rule.

## Checks

```sh
pnpm run update:options
vp run check
nix build .#checks.$(nix eval --raw --impure --expr builtins.currentSystem).home-manager
```

Document a new user-facing option in `README.md`.
