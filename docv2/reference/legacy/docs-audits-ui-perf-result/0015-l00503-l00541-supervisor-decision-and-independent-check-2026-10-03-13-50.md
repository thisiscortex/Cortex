## Supervisor decision and independent check (2026-10-03 13:50)

- **W5 accepted as done.** The ≤2 renders/60 s idle target means actual
  unchanged component instances. That is proven at zero by the mounted
  sidebar/status fixtures. Aggregate harness name counts include retained
  alternate fibers and are an upper bound, not the acceptance metric.
- **Independent rerun** by the supervisor, 1 run each, Node 22 `CORTEX_NODE_BIN`,
  same harness and selection, against `/tmp/cortex-ui-perf-baseline-standalone`
  and `/tmp/cortex-ui-perf-final-standalone`:

  | Scenario | Measure | Baseline | Final |
  |---|---|---|---|
  | idle-session (60 s) | requests | 243 | 199 |
  | idle-session (60 s) | bytes | 12,607,302 | 43,869 |
  | idle-session (60 s) | commits/s | 1.433 | 0.033 |
  | idle-session (60 s) | duplicates | 0 | 0 |
  | idle-session (60 s) | browser errors | — | 0 |
  | idle-home (60 s) | requests | 88 | 73 |
  | idle-home (60 s) | bytes | 533,466 | 21,909 |
  | idle-home (60 s) | commits/s | 0.250 | 0.000 |
  | idle-home (60 s) | duplicates | 3 | 0 |
  | idle-home (60 s) | browser errors | — | 0 |

  Request counts drop only modestly by design: poll cadences were kept for
  freshness, and unchanged polls are now bodyless 304s.
- Supervisor reran these and they passed:
  - `tsc`;
  - page/runtime/catalog ETag;
  - runtime approval;
  - catalog conditional and freshness;
  - UI shared reads;
  - sidebar hygiene;
  - the full renderer;
  - transcript worker, file-identity and incremental;
  - local-llm-adapter;
  - usage-limit-continuation.
- **Do not commit the raw evidence directory** as is: 223 MB, 867 files,
  absolute home paths and session ids. Commit `RESULT.md` and the summary JSONs
  only.
