## Final cumulative paired comparison

Control: original accepted HEAD baseline artifact `/tmp/cortex-ui-perf-baseline-standalone`. Final: `/tmp/cortex-ui-perf-final-scope-standalone`, build `Dvy7BziQhkWVpZo1WWg4j`. **Only this cumulative comparison sets CORTEX_NODE_BIN to `~/.nvm/versions/node/v22.23.2/bin/node` in both server environments**, matching packaged Electron's supplied Node path (`electron/main.js:649`). The accepted harness is unchanged. All 34 raw files are linked by `cumulative-node22-summary.json`; endpoint/cadence/duplicate details are `cumulative-node22-details.json`; explicit environment/counts are `final-comparison-environment.json`.

| Metric | Baseline median (min–max) | Final median (min–max) | n/variant |
| --- | --- | --- | --- |
| Cold first row, ms, Node path supplied | 130.2 (120.8–133.1) | 126.4 (104.0–131.5) | 5 alternating pairs |
| Warm switch, ms | 22.80 (13.90–89.50) | 22.40 (13.30–85.60) | 12 switches / 3 pairs |
| External append, ms | 953.210 (952.901–954.839) | 963.540 (957.234–965.753) | 3 pairs |
| Home commits/s | .250 (.250–.300) | .033 (.033–.033) | 3 × 60 s |
| Session commits/s | 1.383 (1.383–1.383) | .067 (.033–.067) | 3 × 60 s |
| Session page CDP encoded bytes / 60 s | 12039247 (12039247–12039255) | 20046 (20045–20047) | 3 |
| Runtime GETs / 60 s | 89 | 60 | 3 |
| Home catalog GETs / 60 s | 18 | 8 | 3 |
| Home catalog CDP encoded bytes / 60 s | 510126 (510096–510126) | 85243 (85238–85243) | 3 |
| Home catalog 304-only encoded bytes after first walk | Repeated full walks | 0 (0–0), five 304s/window | 3 |
| Opening first-second requests | 19 (19–19) | 16 (16–16) | 5 |
| Opening concurrent duplicate GETs | 1 (1–1) | 0 (0–0) | 5 |
| Switch-window concurrent duplicate GETs | 5 (5–5) | 0 (0–0) | 3 |
| Program GETs / 60 s session | 6 | 6 (6–6) | 3 |

Cold median improves 2.9%, warm median improves 0.4 ms within overlapping noise. Both authoritative cumulative paired open/switch gates pass. Append increases 10.3 ms, remains ≤1.5 s and original baseline +100 ms. Idle page encoded bytes fall **99.8335%**. Runtime reads fall 32.6%; home commit median falls 86.7%, session commit median about 95.2%. There are zero final concurrent duplicates in all five scenarios. The first-second request count drops without postponing opening work.

Catalog steady-state versus complete window: every final home window includes exactly one three-page 200 walk, then five bodyless 304s. Window reduction is 83.29%; 304-only steady-state encoded body reduction is 100%, meeting the plan's ≥90% steady-state criterion. CDP encoded length includes headers for some responses and reports 0 for 304; **0 is not a zero-wire-traffic claim**. No catalog code was changed to chase the window number.

Earlier **without CORTEX_NODE_BIN**: accepted W0 baseline-final cold first-row median 1005.8 ms (999.9–1010.6), n=3. Final-tree W5-scoped paired control 881.5 ms (879.6–922.3) versus final 867.1 ms (867.1–867.3), n=3. W1's authoritative repaired pairs are separately 917.2 → 914.9 ms, n=5. These earlier numbers include the measured login-shell Node discovery cost and are retained; W0 versus later W5 is historical/unpaired and is not substituted for the final cumulative paired gate. The Node-supplied cumulative 130.2 → 126.4 ms is the realistic packaged-style comparison.

Freshness and caller verification: final external-append pairs all pass; final real new-session sidebar samples are 9517.360/9514.937/9506.854 ms; W2's actual-hook approval samples about 926–936 ms remain valid because that observer is unchanged. Mounted final sidebar tests prove working-dot update/removal through the memo boundary, new session/project publication, own/other-project and draft selection, CWD highlight, open/delete callbacks, zero unchanged subscriber commits and optimistic/notification repair. Full renderer covers popup/main approvals, stream/tail/backfill/navigation/legacy paths. Focused ETag verifier remains green, including parser/settings invalidation and selector isolation. Final build/typecheck pass. No stream cadence/buffering or API JSON shape changed.

Remaining limitation: W5's **literal aggregate name-count ≤2** is not achieved/proven by the accepted reference-comparison instrumentation. Exact no-change row/status proofs are zero; raw retained-fiber aggregates and real reconciliation commits remain. No answer to the metric interpretation question has arrived, so W5 remains **partial**, without claiming complete acceptance or silently changing the target. No further code is added to suppress fresh data or to alter the harness. Cold dev transport/compile miss and its clearly labeled causal replay are also retained as limitations, not acceptance data.

Final verification records: `final-page-etag.log`, `final-typecheck.log`, `w5-scope-hygiene.log`, `w5-scope-renderer-full.log`, `w5-ui-read-expiry-final.log`, `w5-activity.log`, `w5-real-new-session-{1,2,3}.json`; earlier focused W1–W4 command/result ledgers and proven pre-existing failures remain above. The final broad dirty-tree detect-changes output is `final-detect-changes.txt`; individual authorized risks/caller mappings are recorded per workstream. Source/harness/HEAD consistency is `final-consistency.json`. Protected installer hashes still match; prior cleanup stays intact; no commit/push/tag/branch/worktree operation was performed. `final-processes.json` contains only the retained user server PID 17372; all owned servers/builds/benchmarks stopped.

Blocked / needs owner decision: W5 render-count interpretation only. Out of scope, seen: cold-dev compilation/queue freshness budget and generic-name/retained-fiber counting limitation. Final status: W0 done, W1 done after paired regression fix, W2 done, W3 done, W4 done (cache cadence corrections included in final code), W5 partial pending literal render-count acceptance.

