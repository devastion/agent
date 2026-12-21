# Choosing a test boundary

| Risk                                | Prefer                                                   | What to check separately                                    |
| ----------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------- |
| Incorrect parsing or transformation | Real parser with a small representative fixture          | Compatibility with older input formats                      |
| Wrong path, permissions, or cleanup | Real temporary directory with an isolated home           | OS-specific filesystem behavior                             |
| Incorrect outgoing request          | Local server recording method, headers, and body         | Provider-specific constraints against a documented contract |
| Retry or timeout logic              | Injected clock and a scripted sequence of responses      | Cancellation and cleanup with the actual runtime            |
| Duplicate external effects          | Fake service recording operation IDs and committed state | Actual service guarantees for replay                        |

For a retry test, simulate a successful write followed by a lost response. Verify one committed result after retry. A mock that simply throws before every write cannot expose duplicate effects.

When a fake models business rules, run the same contract examples against the real implementation in an isolated environment. Otherwise the fake and the test can agree on the same incorrect assumption.
