# Cutover for [system]

**Owner** [name] · **Window** [time zone] · **Last safe reversal point** [event]

## Compatibility

| Reader | Writer | Supported formats | Evidence |
| ------ | ------ | ----------------- | -------- |
| Old    | New    |                   |          |
| New    | Old    |                   |          |

## Execution

| Stage           | Entry condition | Action | Success signal | Stop condition | Recovery |
| --------------- | --------------- | ------ | -------------- | -------------- | -------- |
| Prepare         |                 |        |                |                |          |
| Backfill        |                 |        |                |                |          |
| Switch traffic  |                 |        |                |                |          |
| Retire old path |                 |        |                |                |          |

## Reconciliation

Record the checkpoint, source and destination counts, mismatched records, and how concurrent writes are replayed. Attach evidence from the recovery rehearsal.
