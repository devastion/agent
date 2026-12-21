# Tool outcomes after a write request

| Observation                           | Result to expose                           | Safe next action                                         |
| ------------------------------------- | ------------------------------------------ | -------------------------------------------------------- |
| Invalid input before execution        | Invalid field and expected constraint      | Correct the input                                        |
| Permission denied                     | Denied operation and scope                 | Stop or obtain authorization through the configured flow |
| Cancelled before commit               | No change made                             | Retry only if the task resumes                           |
| Timeout after submission              | Unknown outcome and operation ID           | Query status before another write                        |
| Commit confirmed, notification failed | Committed resource ID and failed follow-up | Retry the notification alone if appropriate              |

For example, a job submission can return the following result after losing the acknowledgment.

```json
{
  "state": "unknown",
  "operationId": "example-42",
  "nextAction": "check_status"
}
```

A client can distinguish this from a rejected request even if both share the same transport error. Use an opaque ID and keep request bodies and authentication details out of diagnostics.
