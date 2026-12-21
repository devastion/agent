# Interpreting a benchmark

- **Slow first request.** Separate process startup, initialization, and initial cache population. Restart between cold trials. Retain the same process for warm trials.
- **Steady drift.** Alternate baseline and candidate order. Record thermal throttling, background work, and changing dataset sizes.
- **Long tail.** Report sample count and distribution. The 99th percentile from twenty requests describes little beyond the slowest observed request.
- **Async throughput.** Count completed work at a fixed concurrency. Include queue time and failed operations. A benchmark ending when work is scheduled can make deferred work appear free.
- **Memory growth.** Compare retained memory after equivalent work and idle periods. Track peak usage separately. Bounded cache growth and an unbounded retained collection require different fixes.

For a duration change, report the signed difference and divide it by the baseline to obtain the relative change. A drop from 200 ms to 150 ms is 50 ms less latency, or 25% lower. Measure throughput independently.
