### Accepted W0 baseline — final harness, 3 runs per scenario

Raw medians/min/max below are current measurements; there is no product after variant yet. `w0-summary.json` and `w0-consistency.json` retain exact values and source identity checks.

| Metric | Median | Min | Max | n | Raw JSON |
| --- | ---: | ---: | ---: | ---: | --- |
| Home commits/s | 0.250 | 0.250 | 0.300 | 3 | [1](2026-10-03-idle-home-baseline-final-1.json) [2](2026-10-03-idle-home-baseline-final-2.json) [3](2026-10-03-idle-home-baseline-final-3.json) |
| Catalog encoded bytes / 60 s | 510126.000 | 510126.000 | 510126.000 | 3 | [1](2026-10-03-idle-home-baseline-final-1.json) [2](2026-10-03-idle-home-baseline-final-2.json) [3](2026-10-03-idle-home-baseline-final-3.json) |
| Catalog requests / 60 s | 18.000 | 18.000 | 18.000 | 3 | [1](2026-10-03-idle-home-baseline-final-1.json) [2](2026-10-03-idle-home-baseline-final-2.json) [3](2026-10-03-idle-home-baseline-final-3.json) |
| Subscriber requests / 60 s | 6.000 | 6.000 | 6.000 | 3 | [1](2026-10-03-idle-home-baseline-final-1.json) [2](2026-10-03-idle-home-baseline-final-2.json) [3](2026-10-03-idle-home-baseline-final-3.json) |
| Session commits/s | 1.400 | 1.383 | 1.433 | 3 | [1](2026-10-03-idle-session-baseline-final-1.json) [2](2026-10-03-idle-session-baseline-final-2.json) [3](2026-10-03-idle-session-baseline-final-3.json) |
| Page encoded bytes / 60 s | 12039254.000 | 12039248.000 | 12039254.000 | 3 | [1](2026-10-03-idle-session-baseline-final-1.json) [2](2026-10-03-idle-session-baseline-final-2.json) [3](2026-10-03-idle-session-baseline-final-3.json) |
| Runtime requests / 60 s | 89.000 | 89.000 | 89.000 | 3 | [1](2026-10-03-idle-session-baseline-final-1.json) [2](2026-10-03-idle-session-baseline-final-2.json) [3](2026-10-03-idle-session-baseline-final-3.json) |
| 200 page response ms | 16.844 | 8.504 | 589.104 | 180 | [1](2026-10-03-idle-session-baseline-final-1.json) [2](2026-10-03-idle-session-baseline-final-2.json) [3](2026-10-03-idle-session-baseline-final-3.json) |
| Cold first row ms | 1005.800 | 999.900 | 1010.600 | 3 | [1](2026-10-03-open-session-baseline-final-1.json) [2](2026-10-03-open-session-baseline-final-2.json) [3](2026-10-03-open-session-baseline-final-3.json) |
| Requests in first second | 11.000 | 11.000 | 11.000 | 3 | [1](2026-10-03-open-session-baseline-final-1.json) [2](2026-10-03-open-session-baseline-final-2.json) [3](2026-10-03-open-session-baseline-final-3.json) |
| Open duplicate GETs | 1.000 | 1.000 | 1.000 | 3 | [1](2026-10-03-open-session-baseline-final-1.json) [2](2026-10-03-open-session-baseline-final-2.json) [3](2026-10-03-open-session-baseline-final-3.json) |
| Warm switch first row ms | 21.600 | 13.500 | 88.300 | 12 | [1](2026-10-03-switch-sessions-baseline-final-1.json) [2](2026-10-03-switch-sessions-baseline-final-2.json) [3](2026-10-03-switch-sessions-baseline-final-3.json) |
| Click cadence ms | 3000.100 | 2998.500 | 3002.200 | 12 | [1](2026-10-03-switch-sessions-baseline-final-1.json) [2](2026-10-03-switch-sessions-baseline-final-2.json) [3](2026-10-03-switch-sessions-baseline-final-3.json) |
| External append ms | 953.160 | 952.608 | 974.005 | 3 | [1](2026-10-03-external-append-baseline-final-1.json) [2](2026-10-03-external-append-baseline-final-2.json) [3](2026-10-03-external-append-baseline-final-3.json) |

W0 acceptance: all five scenarios × 3 completed, same harness SHA and selected source identities. One-second page reads, three-page catalog walks every 10 seconds, and two subscriber poll owners (6 reads/minute) reproduce the requested pattern. Concurrent duplicate overlap is timing-sensitive; do not equate a zero-overlap run with one poll owner.

Limitations: 1440×1000 headless Chrome, clean temporary Cortex state/profile, real live HOME catalog; selected finished source files are pinned but the whole HOME catalog is not frozen. No other build or bench ran during accepted measurements. Process inventories use `comm`, not potentially secret-bearing argv. Row timing is first readable DOM content, potentially the intentional preview, not canonical sync readiness. A page response outlier and all min/max noise are retained.

Freshness proof: all 3 appends used owned temporary files and verified the server-resolved source path before the write. All were ≤1500 ms. Running streams, pending approvals, activity dots, new-session discovery, remote resume, legacy page-less providers, send epochs and load-earlier were not separately exercised in W0, which changed no product client. They remain required before any client optimization is accepted.


