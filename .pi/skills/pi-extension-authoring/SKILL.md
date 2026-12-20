---
name: pi-extension-authoring
description: Write or change pi extensions in this repository, both project-local .pi/extensions and bundled extensions/. Use when adding an event hook, tool guard, status indicator or system-prompt change for the agent.
---

# Pi extension authoring

Read the pi docs at `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` (version 1.10.0) before relying on an event name or result shape. Check the installed types in `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts` when a field is unclear.

## Where code goes

- `.pi/extensions/*.ts`: tools for working on this repo. They load only in trusted projects. Each file default-exports `(pi: ExtensionAPI) => void`.
- `extensions/index.ts`: behavior shipped in the `agent` CLI. Add entries to its `extensions` array. Constitution principle II says new CLI behavior goes here, not in pi patches.
- `lib/` (`@devastion/lib`): code shared by `extensions/` and `.pi/extensions/`. Modules live in `lib/src/<topic>.ts`. Each one is re-exported from `lib/src/index.ts`, and consumers import from `@devastion/lib`. Path helpers go in `lib/src/path.ts`. The only exception is UI code: it goes in `lib/src/ui/`, is re-exported from `lib/src/ui/index.ts` (not from the root index), and is imported from `@devastion/lib/ui`. Do not add other `exports` subpaths. Tests go in `lib/tests/<topic>.test.ts`. Add a helper to an existing topic before creating a new module, and add code only when it already has an importer.

## Rules from the constitution

- No comments in project-owned code, including `//`, `/* */` and JSDoc. The only exception is the hashbang line. Put intent in names, types and tests.
- Strict TypeScript with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature`. Narrow `unknown` with type guards. Do not use unchecked casts.
- ESM, `node:` imports, `.ts` import extensions, `import type` for type-only imports, single quotes.
- Every extension needs a test that imports from `vite-plus/test` and the extension module. Test the exported pure helpers. Keep the default export a thin wiring function. Put tests for `.pi/` resources in `.pi/tests/`; tests for `extensions/` and `cli.ts` stay in `tests/`.
- Do not add an extension option or hook for a hypothetical future need.

## Event patterns in use

- `tool_call`: return `{ block: true, reason }` to stop a call. Narrow `edit` and `write` inputs with `pathInput` and `projectPath` from `@devastion/lib`. See `.pi/extensions/generated-guard.ts`.
- Guards on `edit` and `write` (`generated-guard`, `no-comments`) do not see `bash`. A `sed -i`, redirect or script can still change a protected file, so treat them as a check on the agent's normal edits, not a barrier.
- `tool_result`: return a partial patch. Keep `structuredContent` only when `content` is unchanged. See `.pi/extensions/no-comments.ts`.
- `session_start` and `agent_settled`: notification-only. Use `ctx.ui.setStatus` or `ctx.ui.notify`. `agent_settled` is the final boundary for a run. `agent_end` is not.
- `before_agent_start`: mutate `event.systemPromptOptions.sections[key]` in place. This avoids replacing the whole system prompt and the cache miss that comes with it. See `.pi/extensions/speckit-status.ts`.

## Verify

```bash
vp run build
vp test run .pi/tests/<name>.test.ts
vp run check
vp run knip
```

`vp run test` builds first, so run it before any merge. `vp run knip` must report nothing new.
