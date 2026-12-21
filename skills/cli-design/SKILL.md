---
name: cli-design
description: Design or revise command syntax, terminal interaction, scriptable output, and exit behavior.
---

Start with actual invocations for an interactive user and a pipeline. Check neighboring commands for flag spelling, positional argument rules, configuration precedence, and help conventions. Account for values beginning with a dash and paths containing spaces.

Define the result stream, diagnostic stream, and exit status for success, empty results, partial failure, and invalid input. Keep progress and color out of machine-readable output. Decide what happens when input is piped and a required answer is missing.

Exercise the examples in a terminal and with redirected streams. Check cancellation, stable machine output, and whether an existing script would misinterpret any changed status or field.
