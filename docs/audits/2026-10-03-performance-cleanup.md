# Performance and extraction audit — 2026-10-03

Baseline: `9781dcd6`, existing branch/HEAD retained; checkout initially clean.
This record distinguishes candidates from verified changes. No remote repository
will be created: new package boundaries must first pass local tests.
User steering: **no commits or pushes during this work**; all patches and
verification evidence stay local for review.

## Standing workflow

Scan tracked source and recent commits, trace callers and dynamic/script usage,
record affected build/install/update surfaces, measure before/after the same
workload, finish verification of one boundary before moving to the next. Preserve
user state and other agents' changes. The same requirements are in `AGENTS.md`.

## Reviewed changes

| Commit | Boundary and evidence to preserve |
| --- | --- |
| `9eab126d` | ChatView decomposed into `components/chat/`; the old entry is a four-line compatibility export. AGENTS previously still called it an untouched 7,600-line coordinator; that ownership guidance is now corrected. |
| `a0af6bb7`, `b65da007` | Electron runtime-only dependency manifest, selected VAD assets, shared support archive and runtime-only installer |
| `bb69da61`, `d57c0a0e` | Serialized response cache, streamed reads/JSON delivery, worker retirement, history/provider scheduling |
| `ed8c4761` | Header-only goal cwd and process-global Codex app-server pool; dev HMR retention remains an open finding |
| `dc11ae81` | Messenger workers/dependencies now app-owned; preserve Core managers, orphan protection, install lifecycle and external verifier source requirement |
| `3b50c12f` | AI Trader payload app-owned; Core retains native lifecycle, inference, wallet/approval and migration |
| `6602598b` | Travel Flights app-owned; preserve retry-bounded legacy migration from settings |
| CapForge migration series through `1aa30d4e` | App-owned package has live evidence; Core legacy source/runtime cannot be removed until migration and fallback are qualified |

## Initial scan

All 3,369 tracked paths inventoried; 2,375 readable non-document/non-frozen-source
text files searched for direct dependency references. This is a candidate scan,
not a proof of full runtime reachability. Inspected launch, standalone asset copy,
Electron manifest, support runtime manifest and release workflow callers.

Confirmed candidate: old launcher dependencies `concurrently`, `cross-env`,
`wait-on`; `scripts/electron-dev.js` owns spawning/port/lifecycle directly.
`@tailwindcss/postcss` has no configuration or call site; OpenBot uses the
explicit Tailwind CLI and checked-in generated CSS, which must remain supported.

## Dependency removal measurement (candidate snapshot)

Same Node 22.23.2/Bun 1.3.14/macOS arm64 machine, warm package cache, isolated
fresh trees, lifecycle scripts disabled, one warm-up per variant and five
alternating AB/BA pairs. Baseline Next compilation was CPU-active throughout
both variants; these are dependency materialization measurements, not clean
application installation or renderer responsiveness.

| Metric | Before | Candidate | Delta |
| --- | ---: | ---: | ---: |
| Install median | 1,404.946625 ms | 1,335.367625 ms | -4.95243% |
| Min–max | 1,377.347667–1,431.046917 ms | 1,312.666083–1,349.845709 ms | Five samples each |
| Logical installed bytes | 1,058,404,964 | 1,048,884,145 | -9,520,819 |
| Regular files | 74,714 | 71,631 | -3,083 |
| Bun installed packages | 1,026 | 995 | -31 |

Raw samples and input SHA-256s:
[`2026-10-03-dependency-install-bench.json`](2026-10-03-dependency-install-bench.json).
The candidate npm lock removes 30 package locations, adds none, and changes no
retained package version. Bun re-hoists dependencies; every retained resolution
record exists byte-for-byte in the old lock. No new package resolution was added.

## Completed verification

Baseline standalone build passed with Node 22.23.2 in 457,931.465417 ms
(includes the one-second diagnostic observation; not a clean A/B build-speed
measurement). The dependency patch passed standalone build in 461,047.093042 ms.
The difference is +3,115.627625 ms (+0.6804%); one build each with unequal cache
history does not establish a speed regression or improvement. Baseline manifests,
locks and temporary logs: `/private/tmp/cortex-perf-20261003`. Source cleanup
started only after all dependency-boundary gates passed.

Baseline typecheck passed (4,322.458 ms). Dependency locks, launcher (13 pass,
one platform skip), updater and support archive/installer recovery tests passed.
The first Bash fixture invocation was sandbox-denied at `/dev/fd`; running the
same isolated fixture outside the sandbox passed. The first diagnostic build
was interrupted by an incompatible inspector-close expression and is excluded
from performance evidence. The subsequent baseline passed. The temporary
inspector was subsequently closed through Node 22's synchronous builtin API.

The build CPU profile shows glob traversal/lstat/GC. A one-second observation
found broad `**/*/runtime/**/*`, `**/*.json`, `**/*.jsonl` and external Windows
path globs inside the checkout. Next 15.5.21 constructs its webpack trace plugin
with an empty `traceIgnores`; output trace exclusions are applied later. This is
a high-priority investigation, not authorization to disable tracing or remove
packaged assets. No tracing settings have changed.

Post-change lock parity, launcher, updater, support/installer recovery, asset-copy
policy and typecheck passed. Tailwind CLI rebuilt the existing 40,765-byte OpenBot
CSS byte-for-byte (SHA-256
`faedee99b40fdad044adf5a568f891deac8d6c607d67d8ae7456c2d1de26f62d`).
Bun leaves the four extraneous package directories in the existing checkout's
module tree; the measured savings apply to fresh frozen dependency trees, not
in-place reclamation. Support/archive size is not expected to improve materially:
the previous runtime-only manifest already excluded these build/launcher tools.

## Completed orphan-source cleanup

- Removed `lib/assistant-turn-renderer.ts` (4,747 bytes): no static or textual caller,
  including its exported factory/types. Builder's old assistant process/routes
  are gone; current typed chat uses `useLocalTurnRenderer`.
- Removed `lib/local-llm-tools.ts` (1,380 bytes): no caller of `parseLocalTextToolCall` or
  its type. The live Local adapter owns `parseTextToolCall` and tool validation.

Removed source: **6,127 bytes / 170 lines**. No runtime speedup is claimed: these
modules were not imported, compiled or copied into the application. The completed
production build has 291 route trace manifests / 253,432 listed dependency edges;
none references either removed source, and neither exists in standalone. The
post-removal import scan has 1,998 files / 5,886 edges; its only zero-inbound
component/lib modules are three intentional test entrypoints.

Session rendering and Local agent baselines passed. The old Local adapter
verifier failed before deletion because its integration expected Windows-only
recovery on macOS, despite its own unit assertion requiring no macOS recovery.
The fixture now simulates Windows/macOS/Linux and restores `process.platform`
between cases. Production adapter behavior is unchanged. The corrected verifier,
Local agent, stream rendering, typecheck, mounted Electron work/chronology/layout
renderer (35,143.537042 ms), support/installer recovery and updater all passed
after deletion. Source deletions do not invalidate the proven build because
neither source was in its dependency graph; final asset copying is checked again.
Builder's broad verifier is not invoked: it creates temporary Git commits, which
would violate this task's no-commit instruction. No Builder runtime changed.

Raw test statuses/times: [`2026-10-03-verification.json`](2026-10-03-verification.json).
Test-suite elapsed times are verification evidence, not before/after application
throughput measurements; parallelism and incremental caches differ.

## Further improvements, ordered by evidence and risk

1. **Build tracing**: the measured baseline compiles in 6.8 minutes and its
   sampled CPU is dominated by glob/lstat/GC; one build RSS sample was
   4,299,056 KiB (4.10 GiB), not a measured peak or retained-heap estimate.
   Next constructs the webpack tracing plugin without the configured output
   excludes, which take effect later. First qualify a narrower external-user-path
   trace boundary against the same generated-tree fixture, exact runtime asset
   inventory and production server. Do not disable tracing globally or use a
   post-filter as proof of less traversal. No fix or saving is claimed yet.
2. **Optional renderer loading**: main route first-load JS is 689 kB in both
   builds (shared portion 102 kB). `ModalsContainer` statically imports Settings,
   Usage, Builder, tasks, model settings and App Store drawer; the drawer statically
   imports AppStorePanel. Measure per-chunk attribution, panel-open latency and
   startup effect ownership before adding lazy boundaries. A file split alone
   has not demonstrated less shipped JS.
3. **Remaining component ownership**: current SessionsApp 8,033 lines,
   ChatComposer 3,348, AppStorePanel 2,367, BotControl 1,139, internal-browser main
   13,180. Prefer local feature/hook extraction with actual effect-order and
   cleanup proof; these are maintenance observations, not measured speedups.
4. **Further app extraction**: CapForge legacy source is 313 manifest-owned
   assets, roughly 3.7 MiB; removing it needs a qualified legacy receipt/job/model
   migration, rollback and signed app-owned runtime. Bundled Dopamine (~1.2 MiB)
   and OpenBot remain active. Any new app boundary must first pass local artifact,
   provider/native lifecycle, update and uninstall tests before the user creates
   its remote repo. No new repository, branch, worktree, commit or push was made.

## Retained intentionally

The 88,956-byte Windows scratchpad diff was intentionally preserved by
`ee13ba21` as historical Local Concierge investigation evidence; it is not an
unused executable module. Retain it alongside historical plans. Packaged
installers under `dist/` are release assets. The ignored W3I subtree contains
generated `node_modules`, which the add-on copy policy excludes; its 191 MiB
is not a demonstrated package-size saving and user-owned generated state was
not deleted.

Final local standalone smoke passed after source deletion and asset copying:
HTTP `/` returned 200 (105,783 bytes; startup plus first response
2,234.272875 ms). All four VAD/ORT assets returned 200 with exact copied bytes
and SHA-256; individual request times were 13.068583, 3.596041, 17.028125 and
4.000000 ms. These are single functional-smoke observations, not A/B latency
improvements. No microphone, Python model or provider turn ran. The temporary
server was stopped and its port closed. Asset copy again verified 313 CapForge
and five CUA descriptor assets; parser artifact integrity and diff whitespace
passed. `main` remains at `9781dcd6`; the index is unchanged. No commit or push.

Documentation impact: updated `AGENTS.md`, `docs/CODEBASE_MAP.md` and
`docs/DEVELOPMENT.md`. No active API/provider/state/theme behavior changed, so
FEATURES/INTERFACES/DATA_AND_STATE/THEMING contracts remain unchanged. Native
Windows execution, notarized release and complete fresh app/provider/Python
installation are not certified by these local fixtures.
