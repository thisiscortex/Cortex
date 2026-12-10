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

