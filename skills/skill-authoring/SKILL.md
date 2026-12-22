---
name: skill-authoring
description: Create or revise agent skills. Use when writing a SKILL.md or when a skill triggers wrongly.
---

Collect a request that should activate the skill, a nearby request that should go elsewhere, and an ambiguous case. Write a short name and description that distinguish them before the body is loaded. Check the target runtime’s discovery rules and frontmatter parser.

Put consequential decisions, exceptions, and the expected result in SKILL.md. Keep reusable output templates in assets/, deterministic helpers in scripts/, and longer material in references/. Link supporting files by relative path at the decision where they matter. Avoid empty directories and redundant instructions. If the skill directory is read-only, as `.agents/` is in the sandbox, return the proposed text and its path.

Load the skill from its installed location. Replay the cases in fresh contexts where practical. Verify referenced resources work outside the repository and inspect behavior, including unnecessary actions and missed constraints.
