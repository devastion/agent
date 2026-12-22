---
name: agent-tool-design
description: Design tool schemas, permission checks and recovery for model-callable tools. Use when adding or changing a tool an agent calls.
---

Describe the decision a model must make to choose the tool. Compare it with neighboring tools and split operations that require different authority. Specify required inputs, units, defaults, and invalid combinations. Enforce these constraints in the implementation.

Identify the point where effects become irreversible. Define cancellation before and after that point, duplicate requests, and an unknown outcome after a timeout. Return enough structured evidence to distinguish retryable failures from completed work. See [outcome examples](references/outcomes.md).

Exercise invalid arguments, denied permission, cancellation, and a repeated request. Confirm the result gives a useful next action without disclosing credentials or raw sensitive payloads.
