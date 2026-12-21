---
name: prompt-engineering
description: Design or debug prompts and behavioral instructions when model responses fail to meet a defined contract.
---

Collect a representative input, an unsatisfactory response, and an observable success criterion. Check whether missing evidence or a tool limitation explains the failure before changing the prompt.

Separate durable instructions from variable user data. Specify the decision, allowed actions, expected output, and handling of missing information. Resolve contradictions at their source. Use a short example only where it distinguishes plausible interpretations.

Compare the revision with the baseline using the same model, tools, and inputs. Include a counterexample that must remain unaffected. Remove instructions that add length without changing the decisions under test.
