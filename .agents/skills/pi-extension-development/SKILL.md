---
name: pi-extension-development
description: Implement Agent CLI tools, slash commands, lifecycle hooks and bundled extension options. Use when adding a tool, slash command, lifecycle hook or bundled option.
---

Start at `extensions/index.ts` and compare the closest existing factory with the installed Pi types. Check that the event runs in each intended mode. Guard interactive dialogs with both `ctx.mode` and `ctx.hasUI`.

For a new toggle, add it with a default and a description to the schema in `extensions/config.ts`, wire the factory in `extensions/index.ts`, and run `vp test run tests/options.test.ts -u` to update the Nix options and the README table. Test each switch in `tests/extensions.test.ts` and check actual registration in a temporary profile. Release listeners, timers and pending work on session shutdown. Exercise reload as well as startup.
