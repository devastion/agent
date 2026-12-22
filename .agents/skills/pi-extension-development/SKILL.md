---
name: pi-extension-development
description: Implement Agent CLI tools, slash commands, lifecycle hooks and bundled extension options. Use when adding or changing anything under extensions/.
---

Start at `extensions/index.ts` and compare the closest existing factory with the installed Pi types. Check that the event runs in each intended mode. Guard interactive dialogs with both `ctx.mode` and `ctx.hasUI`.

For a new toggle, wire the TypeBox schema, factory, Nix options and wrapper JSON together. Test each switch in `tests/extensions.test.ts` and check actual registration in a temporary profile. Release listeners, timers and pending work on session shutdown. Exercise reload as well as startup.
