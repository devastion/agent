---
description: Rank improvements by value for effort and wait for a selection before building.
argument-hint: '[area, goal, or constraints]'
---

Propose improvements for ${@:-the project and its most common workflows}.

Keep the investigation read-only. Trace the current behavior, inspect existing solutions and look for concrete friction. Prefer extending what works. Drop duplicates, speculative problems and changes whose upkeep outweighs their benefit. Use `brainstorming` or `requirements-analysis` if available. When delegation is authorized and useful, ask `scout` for the relevant paths, `architect` for tradeoffs or `researcher` for version-matched sources.

Recommend at most five items unless asked for more. Rank them by value for effort in one table with stable numbers, names, benefits, effort (S/M/L) and dependencies. For each, cite evidence, give a usage example, name the affected files and explain the main risk. Say when nothing clears the bar.

Ask which numbers to build and stop. If there are proposals, end the report with `### Next steps` followed immediately by one short bullet per proposal, up to eight, in table order. Start each bullet with "Build #N" and include the actual action. Keep each on one line under 240 characters.

After selection, use `implementation-planning` if available. Build only the selected items in dependency order. Ask before adding an unselected prerequisite or expanding scope. Continue independent work if an item is blocked. Run the relevant checks and report results per item. Leave commits to the user unless explicitly requested.
