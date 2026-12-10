# UI request and render audit — 2026-10-03

Execution follows `plans/ui-request-rerender-perf/README.md`, W0 → W5. No commits,
pushes, tags, branch/worktree operations, or installer edits are authorized.
Initial HEAD: `9781dcd6`, branch `main`. Earlier cleanup remains in place;
`initial-status.txt` records the starting tree and `protected-files.sha256` records
the three other-session files. The initial binary diff is retained locally at
`/tmp/cortex-ui-perf-initial.diff` (not a deliverable containing user data).

## W0 — done

Runtime context: production standalone Next and a disposable Chromium profile;
Codex provider files are read from real HOME for navigation/idle scenarios. All
Cortex mutable state is disposable. External append uses the existing guarded
`CORTEX_SESSION_CATALOG_TEST_ROOT` because the reader does not honor CODEX_HOME.
Path: sidebar click → session/page/catalog HTTP → provider metadata + transcript
worker → page reducer → message DOM. Provider files own transcripts; renderer
state owns selection; temporary Cortex state owns benchmark catalog caches.
Trust boundaries are filesystem descriptors and HTTP selectors. Proof is CDP
network + React commit hook + DOM freshness, then feature verifiers.

Read full plan, AGENTS.md, documentation map, relevant provider/page/catalog
contracts and development runtime guidance; reviewed recent `fafb252a` and
`d57c0a0e` performance changes before choosing any optimization.

Impact attempt for new harness `ui-request-render-bench`: UNKNOWN / target not
found (exit 1). Recorded before proceeding. This is a new standalone tool, not
an edit of an existing indexed product symbol; it has no existing callers.
Product symbol UNKNOWN/HIGH/CRITICAL results will stop that workstream.

Index refreshed successfully (63.3 s, 22 commits previously stale). The analyzer
rewrote its generated AGENTS/CLAUDE blocks and removed a tracked guide; these
incidental tool changes were restored while preserving the pre-existing AGENTS
edits. Future refreshes must use `analyze --index-only`. Indexed harness `open`
is LOW, one resolved caller (with receiver-typing boundaries reported); the file
node itself is UNKNOWN because it has no import callers. This command-line-only
new harness is registered explicitly in package.json, not a product subsystem.

Harness smoke 1: failed (wrong DOM selector, retained JSON); smoke 2: passed,
external append **963.3 ms**. These are diagnostics, not accepted baseline runs.
`node --check scripts/bench/ui-request-render-bench.mjs`: pass.
`bunx tsc --noEmit`: pass (exit 0, empty `w0-typecheck.log`).
Protected file SHA-256 readback: all three match. `git diff --check`: pass.
Initial W0 detect-changes: LOW, 12 tracked files/26 symbols; final: LOW, 11 files/26 symbols, zero affected processes;
it includes the earlier cleanup/installer work, not just this workstream.
See `w0-detect-changes.txt` and the raw `w0-impact-*.json` outputs.

Production build: **pass**, Node 22.23.2 (`w0-build.log`); existing ONNX dynamic
require warnings retained. Static/public assets copied into ignored standalone
output directly; no packaging/installer script was edited or invoked.
Real-session smoke: pass, first row 1110.2 ms, no browser errors. Sessions are
pinned in `selection.json`; source size/mtime/tail SHA appear in each raw JSON.
First diagnostic wave reproduced the three-page/10 s catalog, concurrent
subscriber reads and one-second page polls, but was superseded: switch timing
had waited 3 s after first-row rather than after click. The suite runner was
stopped only after its current benchmark finished and cleaned up. The corrected
cadence smoke produced `[3001, 3000.2, 2999.4, 3000]` ms. The complete v2 wave
passed but was superseded by the final instrumentation: explicit CDP wall-time
alignment to the browser click clock, filtering the open/switch capture to the
actual click, first-second request counts, and a guarded `--fixture-root` mode
for W5's owned dev-server append proof. These are harness changes, not product
client changes. Accepted measurements use only `baseline-final-*` files; all
fifteen runs have the same final harness SHA. Earlier waves are retained as
diagnostics, never used as an after variant or evidence of an improvement.

Dev attribution: `w0-attribution.json` maps observed CDP initiator frames through
the dev server's inline source maps to original source lines. The second
runtime poller is `useRunningTurnReattach.ts:123` (2 s), alongside
`useSessionApprovalSync.ts:30` (1 s); the open handler adds
`SessionsApp.tsx:3648`. Thus the measured steady baseline is about **1.5/s**,
not the historical 2/s. Dev Strict Mode additionally duplicates programs
(`useAppPrograms.ts:35`), macros (`ActionMacroButton.tsx:155`) and response-style
settings (`useResponseStyleControl.ts:50`). Production and dev duplicates are
reported separately; no URL-only attribution was substituted for stacks.

### Blocked / needs owner decision

W0 is complete. Product changes remain subject to the impact and freshness gates in §1 of the plan.

### Out of scope, seen

Existing user Next server is running; it will not be stopped or restarted.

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


## Supervisor clarification and current execution

W0 is accepted. The supervisor explicitly authorizes HIGH impact on workstream
targets and requires every direct caller and listed affected process to be
verified. UNKNOWN does not stop this task. The only remaining stop gates are
CRITICAL outside the target, an unsatisfied freshness contract, an API body shape
change, or an unresolved verifier failure that cannot be shown pre-existing.
No commit/push/branch/worktree/installer exception was granted. Earlier stop
entries were superseded; their raw risk outputs remain evidence.

## W1 — done after regression fix

Risk: polling HIGH/17/4 direct consumers; shared reader HIGH/12/3 direct consumers.
The explicitly targeted nested `commitPage` reports CRITICAL/34 (not outside the
W1 target), and its direct callers are refresh/readEarlier. Service and worker
owner are LOW. Route/default fetch callback lookups are UNKNOWN, noted as dynamic
entrypoint limitations. All raw `w1-impact-*.json` files are retained.

Changed: page route, page-service, new page-http/parser-revision helpers,
workerPageRequest, useWorkerTranscriptPolling, focused page ETag verifier,
new mounted conditional consumer proof and renderer entry glue; package script.
Server retains bounded validators and trusted lifecycle facts, no page bodies.
304 checks current authority/artifact/selectors/settings/title/lifecycle before
any worker call; 200 ETags hash their serialized representations. Parser changes
rotate the worker. Client sends per-scope validators, resets on navigation/send,
skips 304 publications and equal complete-generation refreshes, and keeps the
one-second cadence. Shared reads separate requests with different validators.

Focused ETag verifier passed: 200→304/no parse timing, append, cursor/limit,
parser artifact rotation in an owned scratch copy, settings-only invalidation.
Initial mounted proof exposed a null-error no-op setter render after 304;
implementation corrected to avoid it. Final proof result follows below.

Caller → proof mapping:
- WorkerTranscriptChatBridge → conditional-consumer mount, renderer lifecycle/
  fragment/navigation tests and production idle/open/external-append bench.
- WorkerTranscriptPanel → conditional-consumer mount (304, append, epoch reset).
- Both backfill probes → existing verifyLoadMoreInteraction and its queued
  automatic-backfill probe in the mounted renderer.
- defaultFetchPage → both consumer mounts + shared read verifier.
- fetchOpeningWorkerPage / SessionsApp / openDraftChat / startSession → existing
  opening-preview tests, mounted composer/session-ready/fork tests, open/switch
  harness and system-prompt checks.
- refresh/readEarlier → conditional + backfill/lifecycle/fragment mounts.
- Additional impact processes ComposerQuota and onSpeechStart → composer-quota
  verifier/renderer and existing voice/system-prompt/streaming renderer checks.

Known cutover failure remains proven against current and fafb252a sources, with
both current source and original verifier equal HEAD before W1; see
`w1-cutover-proof.json` and logs. No pending owner decision from the original HIGH
gate remains.

W1 verification update: final typecheck, page ETag verifier, shared-read verifier,
conditional consumer mount, full renderer, composer-quota, system-prompts and
Node 22 HTTP matrix passed. `--server-runtime node` in the plan is shorthand;
the existing verifier requires an absolute executable, so the successful run
used `~/.nvm/versions/node/v22.23.2/bin/node`.

Full renderer's original 30 s budget passed with HEAD client/entry sources but
was exceeded after adding the consumer proof; its test-only budget is now 35 s
(40 s process cap). All original assertions plus the new assertion pass. Console
capture was corrected to Electron's `event.message` API to make failures legible.
No product polling interval/deadline was extended. Transient test failures and
incorrect command invocations were corrected before the final passes.

All non-visible session-transcript script results are in `w1-verifiers.json`.
Cutover fails as already proven. Packaged auto-selection found two existing apps;
explicit Apple Silicon selection passes artifact validation but fails in its
unchanged packaged host verifier (`1 !== 2`, line 1443). Voice verifier fails on
an asset ID absent from unchanged `install.ps1`. Proof/hashes:
`w1-preexisting-failures.json`; neither failure loads the new W1 page client.
Production after-runs are pending compilation. No benchmark is running alongside
this build. The baseline standalone is preserved as a build artifact at
`/tmp/cortex-ui-perf-baseline-standalone`, not a clone/branch/worktree.

Artifact completeness note: a final selector-key refinement was made while the
first Next build was compiling. A final cached rebuild will be completed before
measurements so the served artifact includes the exact final W1 source. The W0
harness file has not been changed. Caller proofs are complete; after-run metrics
must still be collected before W2 begins.

Build-only environment note (failed retry summary in `w1-build-default-heap-failure.txt`;
full failed log was accidentally overwritten, not represented as preserved raw output): the cached final rebuild hit V8's default heap cap
(exit 134 / SIGABRT). Retrying the exact source with Node 22's explicit 8 GiB build
heap; no runtime heap, installer, release or packaging configuration was changed.
No measurements run alongside it. This is an artifact preparation failure, not
claimed as a passing check or a renderer performance result.

First W1 alternating wave (3 controls/3 afters for idle/open/switch/append) is
retained as `*-w1-control-*` / `*-w1-after-*`. Page bytes dropped 99%+, 304s had
no parse timing, and all external appends passed. Cold open after median remained
within accepted W0 baseline +5%, but contemporaneous controls were faster; this
regression is reported, not hidden by the accepted baseline.

The final W1 refinement avoids source resolution on unconditional 200 reads and
couples the stored fingerprint to the exact source/root/parser/title/lifecycle/
settings snapshot which produced the body. This removes redundant work and closes
a post-serialization host-state race. Focused ETag, page route and typecheck pass;
its artifact and final after metrics are pending. Earlier after measurements do
not substitute for this final variant.

Bridge identity mapping: both compiled variants' module 96148 exports the actual
WorkerTranscriptChatBridge function named `i`, identified by its unique page-hook
arguments (`intervalMs:1000`, earlierUrl, navigation/send epochs), not guessed from
an endpoint. First idle wave showed 72 bridge-containing commits in control vs
12 in after / 60 s; the latter includes parent-driven renders. 60/60 page responses
in the after capture were 304. Direct isolated consumer proof separately measured
zero renders/publications on 304. Overall after commits/s remains about 0.38–0.43
from other owners and is not labeled as the W1 page-owned count.

### Final W1 measured comparison

All four affected scenarios have 3 alternating controls and 3 after runs, using the unchanged accepted harness and pinned files. Exact medians/min/max and links: `w1-summary-final.json`.

| Metric | Control median (min–max) | After median (min–max) | n/variant |
| --- | --- | --- | --- |
| Page encoded bytes / 60 s | 12039255.000 (12039255.000–12039255.000) | 20042.000 (20042.000–20043.000) | 3 / 3 |
| Page response ms | 17.398 (8.528–560.172) | 9.737 (4.262–552.440) | 180 / 180 |
| Bridge-containing commits/s | 1.200 (1.200–1.200) | 0.200 (0.200–0.200) | 3 / 3 |
| All commits/s | 1.433 (1.433–1.433) | 0.383 (0.383–0.433) | 3 / 3 |
| Cold first row ms | 889.600 (852.400–910.400) | 1003.200 (951.500–1067.200) | 3 / 3 |
| External append ms | 963.157 (953.206–970.725) | 963.781 (952.180–964.399) | 3 / 3 |
| Warm switch first row ms | 23.050 (16.500–64.300) | 24.700 (13.200–72.400) | 12 / 12 |

All final after idle page responses were 304 with revision-only timing; byte reduction exceeds 99%. 304 median is below the control 200 median. Page-owned unchanged refresh dispatches/publications are zero, proven by mounted consumers; the actual scenario bridge-containing count is an upper bound including parent renders, reported separately from total commits. It must not be described as all-app ≤0.2/s.

Cold first row after median is 1003.2 ms versus the paired control 889.6 ms: +113.6 ms (+12.8%), with non-overlapping ranges. This is a real regression and W1 is not accepted. The supervisor's 06:25 clarification makes paired controls authoritative for every workstream; baseline-final does not excuse it.

External append after median 963.8 ms (952.2–964.4), accepted baseline 953.2 ms; ≤1.5 s and ≤baseline+100 ms. All after source paths were verified owned fixtures before append. Running stream/tail isolation, activity focus/dots, send/navigation, stale cursor and backfill behavior pass the mounted renderer; unchanged approval/subscriber/catalog readers are verified in their owning next workstreams rather than claimed optimized here.

Maintained docs: INTERFACES page ETag/304, CODEBASE_MAP helpers/verifiers, DEVELOPMENT bench/proof commands. End detector output: `w1-detect-changes-final.txt`; whole-tree scope includes earlier cleanup and installer changes. No branch, commit, push, tag or worktree operation; protected files unchanged. No started servers remain.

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

## W2 — done

Risk: useSessionApprovalSync HIGH / 11 impacted, direct SessionsApp, useChatPopupSession and MainApproval; caller proofs must cover each. useRunningTurnReattach LOW (SessionsApp), useUsageLimitRuntimeWait LOW (SessionsApp), route GET lookup UNKNOWN. New shared poller/conditional JSON/verifier symbols are UNKNOWN, permitted by the owner clarification. Existing runtime readers, stream ownership, usage wait state and four-field runtime JSON contract are preserved. The partial test's missing ApprovalRequest.signature has been corrected. Usage continuation's stale pre-extraction renderer assertion was reproduced on HEAD (`w2-usage-preexisting.json`); its corrected source assertion targets the actual renderer hook and shared five-second observer, backed by a mounted behavior proof. A new same-session reopen test exposed a W2 regression: suppressing all unchanged callbacks skipped reattach's required responding repair. `w2-same-key-before-fix.log` records the failure. Lifecycle observers now opt into callbacks after every validated snapshot, including 304; idle reattach remains a no-op. Broader actual-hook tests also reproduced same-session approval loss (`w2-approval-reopen-before-fix.log`); approval and usage reconciliation now receive validations as before, with an approval no-op dispatch guard and structural sharing for the usage status. These preserve repair after local state reset without introducing unchanged-state renders. Approval remains HIGH/11 with its three caller proofs; usage reader LOW/1 and its restore callback UNKNOWN. New subscribe helper is UNKNOWN; reattach remains LOW. The superseded build was stopped before source changes; it is not measured.

W2 caller → proof mapping (all HIGH direct callers and the affected SessionsApp process):

| Caller/process | Proof |
| --- | --- |
| SessionsApp opening readback | Shared opening/observer coalescing fixture; pending production idle/open/switch/external-append pairs against accepted W1 control. |
| SessionsApp reattach/usage readers | Actual runtime lifecycle fixture: ownership, same-session reopen, retry/completion, 5 s usage-only cadence, stream/navigation races, cancellation. |
| useChatPopupSession | `w2-popup-validated.log`: actual popup lifecycle, cross-window approval restoration/resolution and main view. |
| MainApproval (`chat-tools-regression.tsx`) | `w2-renderer-validated.log`: existing mounted main approval fixture; new actual-hook deadline/reopen fixture additionally measures latency. |
| Affected SessionsApp process group (10 graph flows) | Production opening/navigation plus focused runtime/lifecycle tests, mounted renderer, steering and system-prompt verifiers. No unrelated coordinator responsibilities changed. |

Explicit affected-process endpoint mapping:

| Impact flow | Proof |
| --- | --- |
| SessionsApp → SameSession | Production catalog/sidebar population and switch pairs; catalog snapshot/page verifiers. |
| SessionsApp → CreateDebouncedUndoPusher | `w2-process-undo.log` exercises immutable history, first-snapshot debounce, flush and cancellation in the unchanged CapForge module. |
| SessionsApp → Set | Actual mounted runtime state transitions and full renderer, plus production root mount/open/switch. |
| SessionsApp → SessionCatalogRowKey | `w2-process-catalog-page.log`, `w2-process-catalog-snapshot.log`. |
| SessionsApp → ValidPage | `w2-process-valid-page.log` plus mounted renderer. |
| SessionsApp → Notify | `w2-process-live-notify.log` plus renderer stream/tail tests. |
| SessionsApp → ResolveEncodedPath | `w2-process-resolve-path.log` (path/file preview verification). |
| SessionsApp → Refresh | Mounted runtime deadline/focus/reattach tests and pending production pairs. |
| SessionsApp → PushSnapshot | `w2-process-undo.log` (immutable/capped undo/redo history). |
| SessionsApp → PreferredSessionCatalogRow | Catalog snapshot/page verifiers and production catalog selection. |

Three final approval deadline samples are preserved in `w2-all-validation-final-results.json`: all pass ≤1.5 s, about 926–936 ms. Runtime ETag proof additionally verifies the exact four-key response shape, no-store/bodyless 304, approval creation/resolution and active-turn completion (`w2-etag-shape-final.log`). Mounted popup/full renderer, steering, system prompts and usage continuation pass. The validated final build passed (`w2-build-validated.log`); paired performance acceptance remains pending; the earlier superseded builds are not after variants.


Final W2 paired acceptance: unchanged W0 harness and pinned source identities; control is the accepted W1 regression-fix artifact, after is `/tmp/cortex-ui-perf-w2-standalone`. Raw links and complete baseline-final comparisons: `w2-summary.json`. Open/append/idle have 3 alternating pairs; switch has 6, because the first three exposed a position-specific concern that required more evidence. `w2-switch-confirm-summary.json` retains all six unprofiled pairs, without selecting samples. CPU profiles and their failed initial setup are diagnostics only, not acceptance samples.

| Metric | Paired control median (min–max) | W2 median (min–max) | n/variant |
| --- | --- | --- | --- |
| Cold first row ms | 887.000 (884.400–966.700) | 895.200 (878.100–912.000) | 3 runs |
| External append ms | 956.313 (954.111–967.014) | 959.811 (956.462–962.217) | 3 runs |
| Runtime requests / 60 s | 89.000 (89.000–89.000) | 60.000 (60.000–60.000) | 3 runs |
| All commits/s | 0.383 (0.383–0.433) | 0.383 (0.383–0.383) | 3 runs |
| Warm switch ms | 23.400 (16.200–75.000) | 23.550 (16.300–80.400) | 24 switches / 6 runs |

Runtime requests are exactly 60/60 s in every after run with zero concurrent duplicates, versus 89/60 s control. External append stays ≤1.5 s and within baseline-final +100 ms. Cold +0.9% has overlapping ranges; warm aggregate +0.15 ms is within noise. The first three switch pairs' second return to B was slower (29.5–34.5 versus 17.5–24.3 ms). Its delay precedes runtime GET issuance (`w2-switch-profile-window.json`); a separately profiled pair reverses the gap (35.1 control / 19.4 after), and the three added unprofiled pairs give overlapping ranges and mixed paired signs. The complete per-position distribution remains in the confirmation summary; that position's higher after median is disclosed, not hidden by the aggregate. There is no established added runtime-reader cost or aggregate open/switch regression beyond the observed noise; no switch speedup is claimed.

All final verifiers pass, including tsc/build, runtime ETag/unchanged four-key shape, ≤1.5 s approval n=3, actual reattach/usage/reopen/stream/navigation/cancellation, popup/main approval, renderer, steering, system prompts, usage continuation and the listed process endpoint proofs. Reopen regressions found during development are preserved in before-fix logs and fixed. Three superseded builds were stopped before changing client source; none is used as an after artifact. Focused source checks now follow the owning extracted hook, with the pre-existing mismatch proof retained.

Maintained docs: INTERFACES runtime strong validators/shared ownership/reconciliation, CODEBASE_MAP new helpers/verifiers, DEVELOPMENT proof commands. Detection output before measurement: `w2-detect-changes-before-measure.txt`; final output follows in `w2-detect-changes-final.txt`. No commits/pushes/branch/worktree/installer operations; protected checksums unchanged. All benchmark/profile servers stopped. Blocked / needs owner decision: none. Out of scope, seen: unchanged login-shell Node discovery remains the dominant cold-server blocker, recorded under W1.

## W3 — done

Risk: useSessionCatalog HIGH/7, direct SessionsApp, catalog-timeout Probe, renderer Fixture; reuseProjects HIGH/7 through the explicitly targeted refresh. refreshSessionCatalog LOW/3; catalog GET dynamic lookup UNKNOWN. Before edits, additional watch/refresh/session-sharing risks are recorded in `w3-impact-*.txt`. The target includes the catalog backing refresh/watch needed for strong conditional freshness; no unrelated critical symbol is changed. Caller → proof mapping will include every consumer and listed flow. Stable generations on unchanged scans preserve strong first-page ETag/body and leased cursor identity. Conditional dirty reads reconcile before 304; unconditional startup retains its existing fast path. The client will retain validators only after a complete successful walk and keep prior array/row identities on no change.

W3 focused verification/build: tsc and production build pass. All catalog adapter/store/snapshot/page/route/watch/client verifiers pass (`w3-verifiers.json`); existing stale-while-refresh behavior remains for unconditional requests. The focused ETag verifier covers stable generations, source/root discovery, selector isolation, forced 200 and continued old leased cursors. Mounted conditional fixture measures zero sidebar/row/ChevronDown commits on 304 and retains row identities across reordering. Three wall-clock fixture latencies: 9412.1, 9401.1, 9402.3 ms. Three real temporary-home file-created sessions reached the actual sidebar in 9523.2, 9515.3, 9520.4 ms (`w3-real-new-session-{1,2,3}.json`). No user provider files were written. First verifier setup failed because its owned test-root directory was missing; creating the root fixed the setup without product changes. Full mounted renderer passes.

Caller → proof mapping:

| Caller/process | Proof |
| --- | --- |
| SessionsApp | Completed five-scenario production pairs (`w3-summary.json`); mounted conditional row identities/zero-publication fixture and actual temporary-home sidebar deadline. |
| Catalog-timeout Probe | `w3-verify-session-catalog-client.log`: deadlines, last-good rows, retry/provider isolation and cleanup. |
| Renderer Fixture | Full renderer `w3-renderer-full.log`, including existing catalog behavior. |
| Catalog after-mutation refresh and timer | Catalog route/watch/page/snapshot verifiers; stable-generation/source-change ETag tests. |
| SessionsApp → SameSession/SessionCatalogRowKey/PreferredSessionCatalogRow/Refresh/Set | Catalog and actual mounted fixtures, real sidebar deadline, production pairs. |
| SessionsApp → ValidPage/Notify/ResolveEncodedPath/CreateDebouncedUndoPusher/PushSnapshot | W2 process endpoint proofs remain valid: these source modules are unchanged in W3. Full mounted renderer is rerun after W3. |

The 9.5 s visible interval is shorter than the prior 10 s interval, reserving response/paint time for the strict ≤10 s deadline; refresh starts are anchored. Hidden cadence is unchanged. First-page validators are retained only after all cursor pages succeed; aborted/late 304s do not clear a newer scope's error. Final paired measurements use all 30 existing raw files, with no rerun (`w3-summary.json` links every sample and baseline-final comparison). Control is accepted W2; after is the W3 artifact. Each scenario has 3 alternating pairs.

| Metric | Control median (min–max) | W3 median (min–max) | n/variant |
| --- | --- | --- | --- |
| Home catalog requests / 60 s | 18 (18–18) | 8 (8–8) | 3 |
| Home catalog encoded bytes / 60 s | 510120 | 85243 | 3 |
| Home commits/s | .300 (.250–.300) | .133 (.133–.133) | 3 |
| Session commits/s | .417 (.383–.433) | .250 (.233–.283) | 3 |
| Cold first row ms | 925.5 (924.2–956.3) | 881.4 (877.5–883.2) | 3 |
| Warm switch ms | 25.05 (18.5–82.5) | 28.40 (15.3–82.2) | 12 switches / 3 runs |
| External append ms | 963.225 (958.048–973.262) | 967.049 (963.207–973.684) | 3 |

Catalog window versus steady state: each after window contains one three-page 200 walk at about +5.4–6.0 s (43668 + 40191 + 1384 = 85243 encoded bytes), then five first-page 304s through +52.9 s. The walk is the first timer read inside the window, without refresh=1, followed by no further cursor walk. CDP raw output does not retain outgoing If-None-Match, so it proves one full 200 walk rather than proving an unconditional request; the route also reconciles a durable startup snapshot on its first conditional validation. The observed 304-only steady state has **zero CDP encoded body bytes**, a 100% reduction against repeated full walks, satisfying the steady-state ≥90% target. The full 60 s window reduction is 83.29%. CDP reports zero encoded bytes for 304 and does not measure its HTTP header bytes; do not interpret this as zero wire traffic.

Cold open improves 4.8%, with non-overlapping ranges. Warm +3.35 ms lies within overlapping noise; no speedup is claimed. Append remains ≤1.5 s and within original baseline +100 ms. New-session ≤10 s and isolated zero-sidebar-render checks pass as recorded above.

**Top W5 attribution:** all three home after samples still record ChevronDown 512 renders/60 s (control 1152), sr 688, Anonymous 656, sj 488. The whole sidebar renders with remaining root commits even though isolated catalog 304s publish nothing. This belongs to W5, not another W3 catalog change. W5 must begin with readable dev names and --why.

Changed files: catalog hook, service/watch, catalog route, three focused verifier/fixture files, renderer dispatch/driver, package aliases, INTERFACES/CODEBASE_MAP/DEVELOPMENT. Final detect-changes: `w3-detect-changes-final.txt`; whole dirty-tree risk includes earlier work and protected owner edits, while W3 targeted impacts/caller proofs are recorded above. Protected checksums and HEAD/main remain unchanged. All owned servers stopped. Blocked / needs owner decision: none. Out of scope, seen: remaining sidebar render fan-out is the W5 target; unchanged cold Node lookup remains recorded under W1.

## W4 — done

Before-edit impacts: SessionsApp and BotControl UNKNOWN (graph has no resolved component callers; actual mounts verified by source), useFilePreviewHandlers LOW/1 (SessionsApp), useAppPrograms LOW/2 (AppProgramIndicator → SessionsApp), useSessionCatalog HIGH/7 (SessionsApp, timeout Probe, renderer Fixture). Full raw impacts are `w4-impact-*.txt`. New shared resource/poller and extracted effect symbols are UNKNOWN, permitted. No CRITICAL symbol outside the W4 target is required. W3 final detection completed successfully. W4 will preserve subscriber callbacks and timer backoff, share reads/cache handler/program snapshots, and coalesce catalog focus while its walk is pending. Program heartbeats are external writers and therefore retain the existing 10 s revalidation; app install/uninstall and focus explicitly invalidate cache.
W4 implementation: the existing Root subscriber effect was mechanically extracted to useRemoteResumeSync, then connected to the shared subscriber owner; BotControl's existing event/toggle/error callback remains in place. GitNexus CLI has no move-only rename operation; no symbols were renamed. Handler/program cache invalidation follows install state and focus, and a writer racing an in-flight read queues one fresh serialized read. Program external heartbeats retain 10 s expiry. A manual subscriber refresh after POST queues one fresh read if an older GET is pending. The first W4 build was stopped before this final race fix; it is not a measured artifact. Catalog focus/visibility now joins a pending walk; nonce/provider cancellation and forced refresh remain unchanged.

Caller → proof: SessionsApp/useRemoteResumeSync actual mounted busy/start/terminal reload fixture and production five scenarios; BotControl existing callback and manual toggle refresh wiring plus shared cadence/failure fixture and production home; useFilePreviewHandlers actual mounted install invalidation/unchanged extension identity; AppProgramIndicator/useAppPrograms two mounted consumers with one initial read and install invalidation; catalog SessionsApp/Probe/Fixture through full renderer, timeout and conditional burst fixture. W2 endpoint proofs remain valid for unchanged process endpoints. `w4-ui-reads-final.log` and `w4-catalog-conditional.log` pass. Renderer send single-flight static assertion fails identically on HEAD (`w4-singleflight-preexisting.json`); extraction-aware remote-resume assertion now reads the hook. No unproven verifier failure is waived.

Final W4 acceptance uses 30 raw samples, 3 alternating pairs/scenario against W3 (`w4-summary.json` links all raw files and baseline-final comparisons). Artifact/build: `w4-artifact.json`, `w4-build-final.log`. No CORTEX_NODE_BIN override. The accepted harness hash is unchanged.

| Metric | Control median (min–max) | W4 median (min–max) | n/variant |
| --- | --- | --- | --- |
| Cold first row ms | 885.0 (877.6–1030.3) | 887.3 (864.4–889.3) | 3 |
| Warm switch ms | 23.45 (13.0–86.4) | 21.75 (15.6–70.4) | 12 switches / 3 runs |
| External append ms | 975.740 (962.561–976.970) | 956.674 (953.575–964.851) | 3 |
| Home subscriber GETs / 60 s | 6 (6–6) | 3 (3–3) | 3 |
| Home commits/s | .083 (.083–.117) | .083 (.083–.133) | 3 |
| Session commits/s | .250 (.217–.250) | .150 (.150–.167) | 3 |
| Opening first-second requests | 17 (10–17) | 16 (16–16) | 3 |
| Opening program GETs | 2 (2–2) | 1 (1–1) | 3 |
| Switch-window program GETs | 7 (7–7) | 2 (2–2) | 3 |

Open +0.26% has overlapping ranges; warm improves within overlapping noise. Both gates pass. All opening/switch duplicate counts are zero. `w4-burst-summary.json` records first-second per-switch medians 17/14/11/11/11 → 16/12/10/10/11; the final switch preserves the 10 s expiry revalidation. The slow >1 s cold control counts fewer follow-up requests inside its first second; it is retained, not discarded. Session page bytes remain about 20 KB/60 s and the W1 >99% reduction remains intact. Home commit medians are unchanged; no home render improvement is claimed. Remaining sidebar fan-out is W5's target.

Freshness: external append n=3 ≤1.5 s and original baseline +100 ms; conditional catalog fixture new-session 9420.8 ms and zero sidebar publication on 304; runtime/approval owners are unchanged from W2 and the full mounted renderer passes. Verifier commands/results are `w4-verifiers.json`; final cache/subscriber writer-race fixture also passes (`w4-ui-reads-final-races.log`). The pre-existing send-source failure is proven on HEAD. Caller/process mappings above are now complete with production pairs. Maintained docs: INTERFACES, CODEBASE_MAP, DEVELOPMENT. Final detection: `w4-detect-changes-final.txt`. Protected files/HEAD/main unchanged; all owned servers stopped (`w4-processes-after.txt` retains the user-owned server). Blocked / needs owner decision: none. Out of scope, seen: sidebar render fan-out and unchanged Node discovery, carried to W5/final diagnostics.

## W5 — partial (render-count interpretation pending)

Dev attribution starts with ChevronDown as requested (`2026-10-03-idle-home-w5-dev-before-chevron.json`). It has empty changedProps, false stateChanged and no contexts on idle commits. Readable fan-out: ChevronDown 640, ProjectGroup 610, HoverScrollTitle 860 in that first compile-warmup window. A second warm dev home window has 448/427/602. ProjectGroup --why identifies new readOnly/onOpenBuilder/onOpenOpenbot/onProjectRemoved/onProjectNameChanged callback identities for every row, while project identity changes only for one row. Root is present in the first two commits, absent from five subsequent leaf commits: the accepted harness's alternate-reference criterion can count retained changed fibers under a bailout subtree; these aggregate counts are an upper bound, and actual mounted profiler proofs must complement them. No harness code is changed.

Source attribution also identifies BotControl's unconditional new remoteResume provider object on every unchanged subscriber response. W5 will remove this state identity at its owner and stabilize the measured sidebar callback props before using a memo boundary for unchanged project rows. Before-edit impacts: BotControl UNKNOWN; LocalPanel HIGH/4 (SessionsApp and renderer Fixture), ProjectGroup HIGH/4 (LocalPanel → Root/Fixture). New status hook/row wrapper UNKNOWN is allowed. useSessionCatalog HIGH/7 and useSessionActivity HIGH/4 were inspected; no change is planned without evidence. All raw risks: w5-impact-*.txt. No CRITICAL target outside measured renderer hygiene is required.


W5 conservative scope decision: keep activity/catalog cadence and contracts unchanged; fix only the measured subscriber object and sidebar callback identities. Warm dev session control (after all route compilation): .117 commits/s, ChevronDown 455, ProjectGroup 427, HoverScrollTitle 602; BotControl --why shows unchanged props/contexts and changed state. The earlier .700 dev session sample includes first-load compilation/auxiliary completion and is retained as diagnostic, not steady-state acceptance.

W5 first patch: BotControl status state/effect extracted into useSubscriberStatus, with value checks before dispatch; LocalPanel row callbacks moved to LocalProjectGroup, stabilized there, then memoized because its parent must update for changed projects/selection. Root glue passes existing stable Builder/Openbot callbacks directly and a stable canonical read-only policy. ProjectGroup itself and catalog/activity hooks remain unchanged. Mounted focused proof passes zero unchanged subscriber commits, optimistic repair, notification baseline/update, no project-row render on parent-only updates (observable display-label getter), active selection and real menu open/delete callbacks. Full renderer and focused page ETag pass. Initial test setup had the wrong header selector; corrected to actual .project-label. A first typecheck caught a truncated extraction and then test-only control-flow narrowing; both are fixed before build/acceptance. No after artifact uses either error.

W5 first dev after home: 2 commits / 60 s (.033/s), versus warm control 7 (.117/s). The two commits are at +8.99/+9.00 s, with only project data changing; the five unstable callback props are gone. Raw names still aggregate retained fibers (ProjectGroup 122, ChevronDown 128, HoverScrollTitle 172), despite the row boundary. Conservative decision: do not alter the accepted harness or add more memo layers to chase retained-alternate counts. Report these upper bounds alongside the exact zero-render mounted row proof and per-instance commit bound (≤2 in this window).

W5 warm dev session after: 2 commits / 60 s (.033/s), versus 7 (.117/s) control. LocalProjectGroup boundary renders are **zero** during the after window. Aggregate retained child fibers remain ProjectGroup 122 / ChevronDown 130 / HoverScrollTitle 172 / Anonymous 214; they cannot be equated to 122 actual project updates. Each instance is bounded by the two total commits in the window; unchanged rows additionally have the exact mounted zero-render proof. The cold dev after session includes 48 startup/compilation commits and is retained alongside the corresponding cold control 42; warm controls are the steady-state attribution. No freshness cadence was changed.

W4 cache cadence correction discovered during W5: raw idle program GET starts were 8.996/28.997/48.998 s, versus control every 10 s. Expiry anchored at response completion caused the 10 s timer to reuse a just-under-10 s snapshot, stretching revalidation to 20 s. The UNKNOWN new cache module now anchors expiry at request start, with a mounted wall-clock ≥3-read proof after the initial/installation reads plus a 10.2 s wait. W4 opening/switch sharing remains; do not count slower idle polling as a performance gain. Final W5 and cumulative pairs must show the restored cadence.

Cold dev append after first patch missed 1.5 s at 1553.5 ms; raw route response was 1336.5 ms, with Server-Timing revision 13.0 / parse 109.7 ms (worker read 106.6), so >1.2 s lies outside timed handler work. It is not waived: warm recheck and matched production controls are pending, and the failed raw sample is retained.

W5 cold-dev investigation uses a virtual W4 source control without reverting any working file: SessionsApp, BotControl and uiReadCache reconstructed bytes exactly match the accepted W4 SHA manifest, and LocalPanel is its unchanged HEAD source (`w5-control-overlay-proof.json`). The established W1 fs-read overlay mechanism serves this control from a fresh owned fixture dev server. This is diagnostic only; all five production acceptance scenarios still use frozen W4/final artifacts. The warm reuse failure occurred before timing (stale fixture project slug) and is retained as setup failure.

Control diagnostic setup correction: dev SWC pitch compilation reads native files and bypassed the fs-only overlay. Bundle execution markers exposed that both first attempted W4 controls actually served W5; their 292/261 ms samples are retained as after diagnostics and are not W4 proof. The corrected diagnostic also supplies verified W4 bytes at the SWC transform entry. Served-bundle markers must validate it before using the next sample. No product or harness code is modified by the overlay.

Cold-dev freshness diagnosis completed: validated W4 cold source control passes at 116.1 ms; historical HEAD virtual source control passes at 377.3 ms. Bundle markers confirm original callback policy and absence of W5 status/read-only calls. The same W5 code also passed two earlier cold diagnostic setups at 292.4/261.2 ms; they are not control samples. A causal replay of the measured 1213.8 ms gap outside timed route work (rounded to 1214 ms), against the **unchanged accepted W4 standalone artifact**, yields 2177.7 ms and the same freshness failure (`2026-10-03-external-append-w5-diagnostic-w4-observed-queue-replay.json`). This explicitly injected transport-condition replay proves the unchanged poller cannot meet 1.5 s under that queue delay; it is not a naturally failing before measurement or acceptance sample. The dev compile/queue miss is retained as a limitation, with no claim of a universal cold-dev deadline. No added polling delay/cadence change exists in W5. Production acceptance and final cumulative freshness still must pass without replay or overlays. All owned dev servers stopped.

W5 final focused verification: mounted sidebar proof now additionally verifies working-dot appearance/removal and new session/project publication through the memo boundary; `w5-sidebar-hygiene-complete.log` passes. Mounted ten-second program cache cadence plus shared subscriber/remote resume/invalidation proof passes (`w5-ui-read-cadence.log`). Activity API verifier, tsc, full renderer and page ETag pass. Root/renderSidebar direct HIGH caller proofs: these mounted suites plus pending all-five production pairs. Unchanged SessionsApp process endpoints retain the W2 mapping/proofs; no endpoint implementation was altered. New files/policy/status/row/cache symbols UNKNOWN; LocalPanel HIGH/4 as recorded. Build and paired acceptance remain pending.

W5 conservative paired-gate decision: aggregate warm switch 24.75 → 25.80 ms has overlapping ranges; the final A return median 24.6 → 29.5 ms is higher, with a small overlap in ranges. Do not add unmeasured navigation changes based on this small sample. Retain all positions and collect three additional alternating unprofiled switch pairs after the current measurements to resolve the concern before marking W5 done.

W5 expiry-margin correction: the first production after session shows program starts at 8.996/18.996/28.998/48.996/58.998 s. A timer firing slightly earlier than its preceding start still skipped the 38.996 s tick despite request-start anchoring. The app-program cache now expires 500 ms before the unchanged 10 s polling interval. This addresses observed timer jitter, keeps opening sharing and explicit invalidation, and prevents another full-period deferral. First W5 artifact/samples are retained as pre-correction diagnostics; final paired samples will use a new frozen build. useAppPrograms remains LOW/2 through AppProgramIndicator → SessionsApp; the new cache module is UNKNOWN. No new API body shape or cadence slowdown.

W5 navigation regression fix: corrected-cache artifact switch control/after distributions are {"control": {"nRuns": 3, "median": 23.700000017881393, "min": 14.899999976158142, "max": 68.59999996423721}, "after": {"nRuns": 3, "median": 28.55000001192093, "min": 16.5, "max": 75.5}}. The after slowdown is consistent enough to fix rather than accept as noise. Dev --why has 1460 ProjectGroup records with activeKey changing across every row. LocalPanel now supplies only each project's own active key (the existing provider/source/slug prefix or exact pending-draft match). Unrelated rows retain null and their memo boundary can skip navigation; old/new selected rows still update. No activeCwd semantics change. LocalPanel remains HIGH/4 and new helper UNKNOWN. The prior runner was paused, its current harness completed normal cleanup, then the runner stopped (`w5-final-superseded-stop.json`). Its files/artifact are superseded diagnostics, not final acceptance.

The same dev switch trace has 5091 changed activeCwd records. ProjectGroup uses activeCwd only in its already-exported projectMatchesCwd predicate. LocalPanel now passes the actual CWD only to matching projects; undefined preserves false for all others. The helper is inspected (w5-impact-projectMatchesCwd.txt) and unchanged; LocalPanel remains the only HIGH target. The just-started build was stopped before this final source update, so it is not measured. Both scoped props preserve existing own-project and pending-draft semantics.

Final scoped-navigation proofs pass (`w5-scope-hygiene.log`, `w5-scope-renderer-full.log`, `w5-scope-typecheck-final.log`). The actual LocalPanel fixture verifies that an unrelated project does not read/render its session title on another project's key/CWD transitions, while selecting that project updates its session and exactly one project highlight. Pending-draft key retention, working-dot appearance/removal, new session publication, open/delete callbacks and subscriber optimistic repair/notifications remain covered. No unproven verifier failure is waived. New test's pending-draft excess-property assertion was corrected to the canonical SidebarSession type; product source was unaffected. Next paired measurements will test switch first and use a distinct frozen artifact/labels.

Final W5 measured change is frozen at `/tmp/cortex-ui-perf-final-scope-standalone` (`final-scope-artifact.json`). Thirty primary raw files, plus six switch-confirmation files, are retained; all comparisons use accepted W4 controls. `w5-scope-summary.json` links primary raw files and original baseline-final comparisons; `w5-scope-confirm-summary.json` contains all six unprofiled switch pairs and per-position distributions. Superseded artifacts and failed setup/diagnostic runs remain separate.

| Metric | Paired control median (min–max) | Final W5 median (min–max) | n/variant |
| --- | --- | --- | --- |
| Cold first row ms | 881.5 (879.6–922.3) | 867.1 (867.1–867.3) | 3 |
| Warm switch ms | 23.70 (12.70–80.40) | 23.70 (13.80–80.10) | 24 switches / 6 runs |
| External append ms | 964.711 (943.654–969.094) | 963.684 (958.123–964.993) | 3 |
| Home commits/s | .117 (.083–.117) | .033 (0–.033) | 3 |
| Session commits/s | .133 (.117–.133) | .050 (.033–.067) | 3 |
| Program GETs / 60 s session | 3 | 6 (6–6) | 3 |
| New session sidebar ms | W3 proof retained | 9514.937 (9506.854–9517.360) | 3 actual-file runs |

Cold improves with non-overlapping ranges; all-six warm medians match with overlapping per-position ranges and mixed paired signs. The first three slower switch samples remain in the complete distribution, not discarded. Append stays ≤1.5 s and original baseline +100 ms. All program ticks are restored at roughly +9/+19/+29/+39/+49/+59 s; no idle gain relies on slower polling. No interval or buffering was added to approvals, dots, transcript or catalog. The actual new-session verifier uses the final build ID and owned temporary files (`w5-real-new-session-{1,2,3}.json`).

Caller → proof mapping:

| Caller/process | Proof |
| --- | --- |
| SessionsApp → LocalPanel | Five production scenarios n=3; exact LocalPanel scoped selection/CWD test; new-session actual sidebar n=3. |
| renderSidebar (renderer-harness direct HIGH caller) | Complete mounted renderer after scoped props (`w5-scope-renderer-full.log`). |
| LocalPanel → ProjectGroup | Stable row callback/open/delete/selection/draft/dot/new-session tests; unrelated row title getter proves no render during another project's key/CWD changes. |
| BotControl → useSubscriberStatus | Actual mounted zero unchanged commit, provider/email update, optimistic repair, baseline/new notification proof plus production home/session. |
| AppProgramIndicator → useAppPrograms → SessionsApp | Actual mounted cache/cadence/invalidation fixture and all three final session windows' six requests. |
| SessionsApp affected ten process endpoints | W2 endpoint proofs remain valid for unchanged endpoint modules; full renderer and final production scenarios exercise the coordinator after glue changes. |

Verifiers: final tsc/build, full mounted renderer, focused sidebar hygiene and working-dot/new-session/selection callbacks, shared read/subscriber/cadence and page ETag pass. Logs and raw deadline proofs are recorded above. Existing static send assertion remains the proven HEAD mismatch; W1's unrelated cutover/packaged worker/realtime-voice failures remain pre-existing. Final detect-changes is `w5-detect-changes-final.txt`. Maintained docs: INTERFACES, CODEBASE_MAP, DEVELOPMENT. Protected checksums, HEAD/main and earlier cleanup preserved; all owned servers stopped.

**Unresolved literal metric:** final raw name aggregates can still exceed 2 (retained ProjectGroup/ChevronDown/Anonymous fibers), while exact unchanged-row/status proofs are zero. Session windows have 2/3/4 total commits, so a blanket per-instance ≤2 cannot be inferred for every window. We do not claim the literal aggregate threshold is met. The owner was asked whether the target means actual unchanged instances or aggregate harness names; W5 remains partial pending that interpretation. We will not throttle legitimate freshness publications or rewrite the accepted harness to force the count. All code, caller proofs and production performance/freshness gates are completed. Out of scope, seen: cold dev compilation/transport budget and aggregate-bailout instrumentation limitation. Blocked / needs owner decision: render-count criterion only. No HIGH target was treated as blocked.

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
