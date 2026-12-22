---
name: incident-analysis
description: Reconstruct an outage from evidence and write a postmortem. Use when a production incident needs a timeline, cause or follow-up.
---

Preserve source timestamps, normalize a working timeline to one time zone, and flag clock skew or missing intervals. Separate the first observed symptom, estimated impact window, detection, mitigation, and confirmed recovery.

Link causal claims to logs, changes, or measurements. Compare affected and unaffected cohorts. Record alternative explanations and confidence when the evidence is incomplete. Distinguish the initiating event from factors that increased impact or delayed recovery.

Use [the postmortem outline](assets/postmortem.md) when preparing a report. Connect each follow-up to a specific failure or missed signal and a way to verify improvement. Remove personal data and credentials from excerpts.
