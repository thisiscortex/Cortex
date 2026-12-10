## Atomicity, bounds, and caches

Several state modules intentionally bound growth or write atomically:

- `settings.json` (`lib/settings.ts`) is written through a sibling temp file
  and a rename, so the messenger sidecars and other readers never see a
  truncated file. `loadSettings()` returns defaults only when the file is
  missing. Any other read failure (EMFILE in a long-running app, EACCES, a torn
  read) answers with `globalThis.__cortexSettingsLastGood`, the last settings
  this process read or wrote. With no such copy it throws instead of handing a
  caller defaults to save over an intact file. The first writer creates the
  product state directory recursively before creating that sibling temp file;
  concurrent first-run writers therefore cannot fail with `ENOENT`. A file
  that is not valid JSON at startup is renamed to
  `settings.json.corrupt-<ms>` before defaults apply. Before
  this, a single failed read during an uninstall's read-modify-write wiped
  `installedProducts` (for example WhatsApp disappearing when Telegram was
  removed). `bun run verify:settings-durability` covers these cases;
- legacy session responses use `globalThis.__cortexSessionResponseCache`, shared
  across Next route bundles and Codex/Meta/Local/Claude stores. Its 64 MiB,
  256-entry LRU retains one serialized representation per provider/home/slug/
  session, validated with the exact representation ETag inputs. It stores raw
  JSON bytes and rejects bodies above a 4 MiB per-entry ceiling before metadata
  accounting or unrelated eviction. Larger bodies use canonical readback without
  admission; accounting uses exact Buffer bytes plus
  twice the metadata JSON UTF-8 bytes and a 512-byte per-entry allowance. This is
  a cache-accounting bound, not a total process-heap ceiling. File identity,
  verified native title, display alias, Claude turn-ending state and effective
  settings invalidate reuse. Active turns/compaction and errors are not cached;
  PATCH, rename and DELETE release entries. It persists no response to disk;
- Codex, Meta and Local retain separate parsed-rollout maps, each with 64 entries
  and a 32 MiB source-byte proxy budget; the existing policy can retain one
  oversized entry. Claude retains four entries under the same default source
  budget. These module-local caches can still be duplicated by route bundles;
  reducing constants does not create a shared parsed-object budget;
- the session-transcript worker keeps a process-local 128 MiB logical LRU of
  normalized pages plus compact incremental parser state. Its isolate retires
  after 60 idle seconds, releasing this ephemeral cache; active/queued work and
  renderer-loaded history are not trimmed. The next request starts a fresh
  validated worker. Complete plain and decompressed JSONL records have a
  separate 16 MiB ceiling; the 256 MiB plain-source, 70 MiB decoded-zstd,
  128 MiB normalized-cache and 2 MiB response budgets remain independent. It
  persists neither raw JSONL nor offsets: provider rollout files remain
  authoritative, worker restart causes a full rebuild, and `.zst` scratch stays under the ignored
  `.cortex-run/session-transcripts/` owner-only temporary subtree. Regression
  transcript/artifact hashes are debug evidence only and are never computed or
  traversed by production session open, pagination, polling, or cache reads;
- session metadata snapshots live under the ignored, package-excluded
  `STATE_DIR/.cortex-run/session-index/`. Each provider/home scope publishes an
  atomic `current.json` pointer to owner-only immutable generation directories,
  each shard contains at most 500 rows, and only the current plus previous
  complete valid generation are retained. Corrupt current data falls back to
  previous. Rows contain metadata only, never messages or credentials, and are
  published with `codexPathPolicyVersion: 1` in Codex/Meta/Local manifests.
  Older or incompatible generations in those scopes are not replayed: the
  first catalog request rescans provider metadata before returning rows. This
  prevents cached Windows verbatim-prefix slugs from seeding broken session
  URLs without changing provider files, settings identities or other-provider
  caches. Rows are
  canonicalized by provider/home/slug/session ID before a new generation is
  written; an older duplicate snapshot is normalized in memory when read and is
  repaired on the next refresh without changing provider-owned files. A
  process-local provider-root watcher stores only dirty/refreshed counters and
  timestamps in memory; it is unref'ed, falls back to a 60-second rescan where
  recursive watching is unavailable, and never persists filesystem events. A
  newly loaded durable snapshot establishes a clean watcher baseline for one
  fallback interval; future filesystem events still mark it dirty immediately;
- the Claude and Codex/Meta/Local catalog scanners keep a process-local per-file
  memo on `globalThis`, keyed by provider home and file path and validated by
  device, inode, size, mtime and ctime from a stat taken before the read. An
  unchanged transcript is not reopened for its title or header; each rescan still
  walks and stats every file. Each scan replaces the memo with the files it
  visited, so a deleted file leaves it and its size follows the provider's file
  count. A failed read is never remembered. Nothing is persisted, because titles
  of later-locked chats must not outlive the snapshot's Chat Lock filtering, so
  the first scan after a restart reads every file again;
- the same scans remember, in process memory, which temp-folder projects were
  found dead, so each dead project skips the full directory resolver. A verdict
  ends when a session changes, a dead directory reappears, or after five minutes;
- catalog Electron fixtures keep provider files in a server-only canonical OS
  temp root and browser state in separate scratch `userData`/`sessionData`
  directories with a nonpersistent partition. They retain real GUI `HOME` and
  never write a test provider path into durable settings;
- per-session settings are pruned to 1,000 recent entries and use temp+rename.
  The `rea` boolean is false for legacy/new rows and enables the installed REA
  MCP only for that exact typed local session; installation alone grants no
  turn access. The setting survives draft/fork adoption like the existing
  Computer/Obsidian/CapForge choices. The REA package and install receipt live
  under `appstore/rea/`; the signed `current/vendor/` tree owns the pinned
  JADX 0.7.1 and Apktool 2.12.1 bridges. Task-scoped dependency installations now
  live under `data/dependencies/<id>/<version>/<platform-arch>/`, with
  `dependency-receipts`, `dependency-jobs`, `dependency-sessions`,
  `dependency-locks` and `dependency-staging` alongside them. Private
  `dependency-checkpoints` hold bounded Evidence/Unknown bundles during worker
  refresh; a failed restore retains its recovery checkpoint. These can contain
  target content and are local data, never error-report payloads. Managed artifacts
  are verified/probed rather than trusted from a receipt; old
  `current/managed/java.json` is a discovery hint. Data survives package
  replacement under the existing App Store policy. Live proxy/install owners
  block removal; dead job owners yield interrupted status. Uninstall does not
  remove external `~/.rea`, analyzer
  installations/licenses, or user-selected Evidence output;
- usage cache uses a version and unique-temp+rename, reusing file summaries by
  mtime/size/parser version. Cache v5 remains readable; older Codex/Meta summaries
  stay visible while asynchronously reparsing to recover per-bucket quota and
  `cache_write_input_tokens`. That inclusive-input sub-bucket is removed from
  uncached input and stored in `cacheWrite5m` as a pricing slot (Codex's TTL is
  30 minutes). One process-global scan per state root is shared across summary,
  session and tool reads in separate Next route bundles. Dashboard quota only
  peeks at the last published index for Codex fallback; quota reads and quota
  refreshes never start or refresh that scan. Partial published indexes copy
  their file map; index-keyed event and
  summary memoization cannot reuse results after a scan publishes new data.
  Temporary writes live under the ignored, package-excluded
  `.cortex-run/usage-cache/` subtree. Persistence serializes file summaries
  incrementally, avoiding a second giant serialized cache string, and skips
  unchanged scans;
- live provider quota loaders are shared on `globalThis.__cortexLiveQuotaLoaders`
  across Next route bundles, coalescing requests and caching success/failure for
  30 seconds, or until one second after the earliest window reset a value reports.
  Running Claude turns (`rate_limit_event`) and default-account Codex app-servers
  (`account/rateLimits/updated`) push in-memory observations through
  `globalThis.__cortexLiveQuotaIngest`; a request started before a push cannot
  overwrite it. A pushed value is cached for at most five seconds, because its
  headers predate that call's own usage; the next read after a turn fetches.
  Burn's quota and countdown clock are component state reset on every opening
  (never persisted); parsers drop a reset later than observation + window length
  + 15 minutes. Codex reads use one turn-less `codex app-server` held on
  `globalThis.__cortexCodexQuotaAppServer` and closed after two idle minutes or any
  failed read; it stores nothing and Cortex still never refreshes a Codex token itself. Antigravity's loader delegates quota authentication to the native
  CLI's zero-turn `/usage` command with auto-update disabled, an eight-second
  process deadline and bounded output. It retains only normalized model-group
  windows and their observation time in memory. Cortex reads/writes no Google
  credential for this path and never logs CLI output. Failure preserves the last
  measured snapshot as stale; local token counts have no subscription denominator.
  Burn owns one renderer request/controller per provider, independent from its
  summary scan polling; a slow Antigravity process cannot mutate summary progress,
  refetch another provider or delay cached Burn statistics.
  The composer keeps a separate nonpersistent renderer resource per
  Claude/Codex/Meta provider; subscribers share its request/timer. Last unsubscribe
  aborts the request, clears timers and fences late responses. Hidden/offline
  composers unsubscribe. No quota or polling preference is written to disk or
  localStorage, and `/api/usage/quota/live` never reads the transcript scan index;
- low-quota advice shares that same renderer quota resource. Only while a fresh
  selected window is ≤10% and the notice is not dismissed does its hook read the
  existing alternative provider status routes (and live general quota for
  signed-in quota-capable alternatives). Requests are bounded to ten seconds
  and aborted on provider/observation/visibility changes or unmount. Only provider
  identities and a short-lived readiness result remain in component state;
  credentials are not copied or rendered. An old readiness result expires after
  sixty seconds. Dismissal is local to the mounted provider/model/reset window,
  never persisted. The user-chosen destination and preparation/error state are
  also component-local. Clicking Switch uses the existing Continue JSONL export
  and attachment path, with the exact source metadata cwd, target revalidation,
  idle-source checks and abort fencing. The raw provider JSONL retains Continue's
  existing local-CLI-only contract; no transcript bytes cross popup IPC. The
  main workspace opens the prepared target draft, and Send remains a separate
  user action. Native popup requests hold one transient promise/id/timer per
  popup (60-second timeout), discarded on source closure/acknowledgement; no
  receipt, credential or transcript copy is persisted by the bridge;
- Knowledge Graph serializes writers with a lock and invalidates its parse
  cache after updates;
- browser diagnostics, history, context, extension logs, saved recordings, and
  action lists have maximums;
- bot/subscriber/log/update reads return bounded tails;
- model and project lists use TTL caches;
- composer project-file enumeration is names-only and process-local, caches at
  most 16 canonical home-contained directories for 10 seconds (2 seconds for
  failures), and persists neither names nor file contents; and
- action macro listings keep a bounded recent set.

New persisted collections should define a size/lifetime policy. Avoid unbounded
JSON read-modify-write stores on a hot path.

