---
name: pi-extension-development
description: Create, debug or upgrade pi coding agent extensions. Use for ExtensionAPI hooks, tools, commands, resource discovery, child sessions and Agent CLI integration.
---

Identify the installed pi version and trace one neighboring extension from registration to shutdown. Find the event or method that owns the requested behavior in the matching docs and declarations. Use the [integration checklist](references/integration.md) to check the relevant lifecycle, permissions and packaging boundaries.

Choose the smallest existing registration point that fits. Describe which sessions and modes should see the behavior, where its state lives, and what happens on cancellation, branch changes or reload. Preserve workspace trust, sandboxing and redaction.

Exercise the normal case and a discriminating failure or disabled case. Verify the packaged CLI separately from the source. Report what you observed and which cases still need a terminal, provider or different platform.
