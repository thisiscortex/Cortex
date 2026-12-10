### W1 regression fix — completed

W2 is paused; its partial runtime poller, hooks, route, tests and opening glue remain in place and unfinished. No W2 work will proceed until W1 passes ≥5 alternating fresh-start cold-open pairs (after median ≤paired control +3%), paired warm-switch/external-append within noise, and >99% page byte reduction. Accepted W0 harness and baseline-final JSON are retained unchanged. Regression-fix impact: `pageWorker` LOW (readPageFieldFacts and readSessionTranscriptPage), `readSessionTranscriptPage` LOW (page GET); new `sessionTranscriptPageHttp` and `sessionTranscriptPageBody` UNKNOWN, permitted by the clarification. Parser revision is UNKNOWN because it is a new W1 helper. ReadSessionTranscriptPageInput is MEDIUM (7 direct type consumers); only an optional internal timings sink was added. Worker cleanup UNKNOWN resets its revision along with its worker. Existing W1 caller proofs remain required. Partial W2 source checksums are pinned in `w2-paused-source-sha256.json`. Diagnostic Server-Timing separates parser validation, worker initialization/read, source authority, lifecycle/settings, serialization and body hashing. Compiled diagnostic copies retain each variant's original client and instrument only its page server bundle; they are disposable build artifacts, not worktrees/checkouts. Raw results and exact instrumentation mapping will be recorded here. The first 200 now reuses the validated worker result SHA rather than validating the artifact before the worker constructor. The HTTP layer reuses the byte-budget-checked serialization. Authority, lifecycle and settings remain checked because they are representation inputs; 304 still revalidates them and the current parser. Full-tree typecheck currently fails solely in the paused W2 runtime ETag verifier (missing ApprovalRequest.signature), so isolated W1 build/type proof excludes that unfinished new verifier; it will be fixed when W2 resumes, not hidden as a W1 pass.


Cold timing evidence: `w1-regfix-timing-breakdown.json` links all diagnostic raw runs. First 3 instrumented fresh-start pairs show control median 895.7 ms (863.1–956.9) and original W1 median 872.6 ms (871.0–978.6); the second pair nevertheless reproduces +115.5 ms. Its worker wait increases 820.538 → 926.282 ms (+105.744), while revision/authority/settings/serialization/body hashing account for <2 ms. Further preview instrumentation shows 5.2–6.3 ms parser CPU, excluding it as the large wait. Concurrent synchronous-call timing overlaps 736–772 ms of the cold page waits. Stack captures (`cortex-ui-perf-sync-10383.json`, `cortex-ui-perf-sync-11052.json`) attribute the dominant 720.4/815.6 ms call to `findNodeBin` → shell lookup in `lib/paths.ts:799`, invoked by `macRecorderPermissions` → actionMacroStatus → GET `/api/action-macro`. The action-macro/paths code and compiled chunk are identical across variants. The failed paired runs also used different process working-directory contexts: control `/tmp/cortex-ui-perf-baseline-standalone`, after checkout `.next/standalone`. The login-shell lookup uses process cwd; a separate 5-pair exact shell-command test (`w1-regfix-cwd-lookup-pairs.json`) ruled out a systematic cwd penalty: temporary control median 693.5 ms (683.9–733.4), checkout median 682.9 ms (667.9–721.0). Cwd is not claimed as the cause. Final controls/afters will both be disposable compiled artifacts under `/tmp`. These are diagnostic runs, not final acceptance; timings from overlapping steps must not be added. The original failed paired result remains a failure, not reclassified by the later samples.

Out of scope, seen: the unchanged action-macro permission path synchronously discovers Node through a login shell and blocks other cold opening requests; recorded without changing that subsystem.


Final regression-fix acceptance uses paired controls, never baseline-final +5%. `w1-regfix-summary.json` contains medians/min/max, every raw JSON link and the retained baseline-final comparison. All source identities and the accepted harness SHA match (`w1-regfix-consistency.json`). Both artifacts run from temporary locations. The cold sample count was fixed at 5 alternating pairs; the other affected scenarios have 3 alternating pairs each.

| Metric | Paired control median (min–max) | Fixed W1 median (min–max) | n/variant |
| --- | --- | --- | --- |
| Cold first row ms | 917.200 (871.600–953.900) | 914.900 (886.600–957.700) | 5 runs |
| Warm switch ms | 23.750 (17.300–138.400) | 25.200 (18.200–79.300) | 12 switches / 3 runs |
| External append ms | 954.949 (953.248–963.225) | 964.351 (962.885–965.962) | 3 runs |
| Page bytes / 60 s | 12039255.000 (12039247.000–12039255.000) | 20044.000 (20044.000–20047.000) | 3 runs |
| Idle page response ms | 18.105 (8.742–41.167) | 10.962 (4.642–43.493) | 180 responses / 3 runs |
| Bridge-containing commits/s (parent-inclusive) | 1.200 (1.200–1.200) | 0.200 (0.200–0.200) | 3 runs |
| All commits/s | 1.383 (1.383–1.383) | 0.433 (0.383–0.433) | 3 runs |

Cold median is 0.25% faster than paired control and passes ≤+3%. Warm +1.45 ms is inside overlapping distributions; no speedup is claimed. Append +9.40 ms is disclosed, with overlapping ranges, ≤1.5 s and ≤control/baseline-final +100 ms. Idle bytes drop 99.8335%; all 180 after page responses are 304/revision-only. Page-owned 304 dispatches/publications remain zero in the actual Bridge/Panel fixture; the scenario bridge-containing number includes parent renders and is an upper bound, not total-app ≤0.2/s. The all-app 0.43/s remainder belongs to later workstreams.

The final cold 200 timing breakdown (5 after runs) is preserved below. Independent parser revision validation has been removed from the first read; worker_init includes the one required constructor validation. Serialization is performed once and reused. Authority, lifecycle and settings remain because they define the response/304 contract.

| Server-Timing step | Median ms (min–max) |
| --- | --- |
| revision | 0.000 (0.000–0.001) |
| parse | 876.758 (832.127–919.298) |
| source | 2.009 (1.640–13.008) |
| authority | 0.080 (0.061–0.099) |
| worker_init | 0.639 (0.490–0.783) |
| worker_read | 860.951 (826.765–913.600) |
| page_validation | 0.010 (0.009–0.013) |
| lifecycle | 0.122 (0.103–0.131) |
| settings | 0.511 (0.497–0.573) |
| fields | 0.184 (0.177–0.233) |
| materialize | 1.395 (1.362–1.629) |
| serialize | 0.419 (0.399–0.441) |
| fingerprint | 0.103 (0.102–0.117) |
| body_hash | 0.192 (0.191–0.198) |
| validator_store | 0.012 (0.011–0.013) |

Verification: focused ETag and shared-read verifiers pass; complete mounted renderer passes; isolated W1 Node typecheck/build pass; HTTP matrix and standalone parser asset rechecks pass. The sweep is `w1-regfix-verifiers.json`; its cutover, immutable packaged worker and realtime-voice failures remain the already-proven pre-existing cases. Two initial checks ran while the build output was absent (standalone artifact and HTTP provenance); both pass after build completion (`w1-regfix-standalone-recheck.log`, `w1-regfix-http-matrix-recheck.log`). The full-tree typecheck's missing signature belongs to the paused W2 test and remains for W2 to finish. Build-only overlay contents/checksums and artifact proof are recorded, and the W2 runtime poller is absent from the W1 client artifact.

End detect-changes: `w1-regfix-detect-changes.txt` reports HIGH / 23 tracked files / 73 symbols / 15 processes across the whole dirty tree, including paused W2, prior cleanup and untouched installer changes. Existing W1 caller → proof mapping above remains verified. Protected file checksums and HEAD/main are unchanged; no started benchmark servers remain. Blocked / needs owner decision: none for W1. W2 now resumes from the preserved partial edits.

