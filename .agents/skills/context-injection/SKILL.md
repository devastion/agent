---
name: context-injection
description: Add saved or generated context to model requests without breaking the prompt cache or trust rules. Use when changing memory recall, routing evidence or any hook that adds messages.
---

Add each item once, after the user's prompt, and leave earlier messages unchanged so the provider can reuse its prompt cache. Return a message from `before_agent_start` for immediate context, as in `extensions/memory/browser.ts`. For slow work, start from `message_end`, where Esc can cancel it, and send the result with `deliverAs: 'steer'`, as in `extensions/subagents/index.ts`.

Require `isTrustedWorkspace` before adding project content automatically. Mask secrets, bound the size and label generated evidence as untrusted data. Continue without the context when it fails. Skip items that the conversation already contains, and allow them again after compaction.

Extend `tests/prompt-cache.test.ts` for each new source. It checks that every request starts with the previous one. Run `vp run build` first because it launches the CLI.
