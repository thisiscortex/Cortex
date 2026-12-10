## Top-level layout

Selection Reply is owned by `components/chat/selection/` (same-row selection,
provider entry keys, range restoration, zoom-aware positioning, action registry
and co-located CSS) and `components/chat/selection-reply/` (draft memory, reply
box/highlight, quote chip, composer bridge and staged chip strip). `ChatShell`
mounts the layer once; `ChatComposer` publishes its acceptance/send bridge and
batches staged replies through its existing submission handler. The four row
renderers expose `data-entry-key` without changing their React history keys.
`lib/selection-reply-format.ts` owns the provider-independent wire convention;
`replyFormat.ts` additionally strips hidden context from newly selected quotes.
`scripts/verify-selection-reply.ts` covers wire/parser and disposable real-reader
round trips. `scripts/session-transcripts/selection-reply-regression.tsx` mounts
the actual shell/composer in isolated Electron; run `bun run verify:selection-reply`
for both checks, or the complete transcript renderer verifier for integration.

Session side chat is owned by `lib/session-side-chat/` (capabilities record,
prompts, bounded replay history, `globalThis` registry, Claude stream-json and
Codex `thread/fork` runners, service and route helpers),
`scripts/side-chat-guard/` (read-only policy served by the `/api/session-side-chat/guard` HTTP PreToolUse hook),
`app/api/session/[slug]/[sessionId]/side-chat/` (start/settings/stop, `message`
NDJSON, `interrupt`) and `components/session-side-chat/` (docked panel,
per-session client store and hook, header entry, quote helper, workspace glue
hook, co-located CSS). `lib/stores/slices/session-side-chat-slice.ts` holds the
active target plus per-target open/prefill maps. `lib/session-workbench.ts` and
`components/session-workbench/` own the session-keyed right-dock tabs, the
Workbench tool menu embedded below Browser New-page History, and the
Browser/Terminal/File/Side-chat adapters, including provider-aware
exact Browser owners, draft resource adoption and the confirmation-preserving
side-chat close event. `electron/workbench-shortcuts.js`, the Window menu,
preload focus bridge and `SessionWorkbenchHost.tsx` route indexed-tab and
contextual close shortcuts without bypassing resource cleanup.
`lib/session-workbench-context.ts` builds bounded hidden
open-resource metadata; `WorkspaceSplitPane`
only coordinates the chat/workbench split. `SelectionReplyLayer` adds the
**Start a side chat** action. `scripts/verify-session-side-chat.ts` covers the guard, history, service
and both runners against `fixtures/session-side-chat/` fakes;
`scripts/session-transcripts/session-side-chat-regression.tsx` is its mounted
Electron selection → side chat check.

Send feedback is owned by `lib/session-feedback/send-feedback.ts` (transcript
build and clamp, hosted POST, error mapping),
`app/api/session/[slug]/[sessionId]/feedback/route.ts` and
`components/session-feedback/` (`SessionFeedbackButton` in the header More
menu, the portal `SessionFeedbackDialog`, co-located CSS).
`scripts/verify-session-feedback.ts` (`bun run verify:session-feedback`) covers
the guards, payload, hosted error mapping and locale parity with a stubbed fetch.

`packages/chat-markdown/` owns the chat Markdown pipeline (`@cortex/chat-markdown`,
v1.0.0, MIT; monorepo is the source of truth, released by subtree split via
`scripts/release-chat-markdown.sh`). `MarkdownMessage.tsx` configures
Streamdown; `MarkdownBlock.tsx` keeps the first-block slash-command rule;
`streamingBlockCache.ts` owns the bounded, per-message Windows streaming tokenizer
and inline-repair caches; `streamingBlockCache.test.ts` compares them against
the original parser across prefixes, rewinds and reference definitions. macOS
keeps the existing splitter/repair path.
`markdownPlugins.ts` (host aggregator over `@cortex/chat-markdown`, plus the
ChatGPT-only markup plugins) and escaped HTML. `lib/chatgpt-markup/` holds the
tag list, the code-aware tag parser and the server-side component data
enrichment; `components/markdown/chatgpt/` turns the parsed tree into Markdown
nodes and draws the data components (citations, files, link and product cards,
images, video, map, charts, graphs, SVG). `style.ts` maps layout attributes to
CSS, `latex.ts` compiles graph expressions, `expression.ts` and `program.ts`
run data-only reply code (no eval) and `template.ts` removes programmed
sections.
`MarkdownMessage.tsx` selects these plugins and whole-document splitting under
the `chatgpt:` web-artifact boundary or `ChatGptMarkupContext` (set by `ChatBody`
for `source="chatgpt"`). `splitMarkdownBlocks.ts` keeps reference
definitions together and withholds incomplete table rows.
`markdownComponents.tsx` maps semantic elements to `MarkdownPre.tsx`,
`CodeBlock.tsx`, `MarkdownTable.tsx` and default link/code leaves; host
behavior (mermaid, file targets, visualize, extra labels, clipboard writer)
arrives through `ChatMarkdownSlots`. Code fences render a language header, a
CSS-counter line-number gutter starting at `startLine`, a `diff` mode for
unified hunks and a wrap/truncate toggle; the remark pipeline is unchanged.
`highlightCode.ts` lazily loads the curated lowlight languages and doubles as
the worker-safe `@cortex/chat-markdown/highlight` entry (keep worker entries
`.ts`: Bun 1.3 does not resolve package subpaths pointing at `.tsx`).
`components/markdown/` is the Cortex adapter: translated labels, host slots,
`MarkdownLink.tsx`/`MarkdownInlineCode.tsx` file targets, `linkTargets.ts`
media/file/download policies, `MarkdownPathContext.ts` cwd from `ChatShell`,
the lazy strict `MermaidBlock.tsx` with portal viewer `MermaidFullscreen.tsx`
and `useMermaidZoom.ts`, plus `cortexComponents.tsx` for static reference
renders. `MarkdownCopyButton.tsx` owns clipboard feedback;
`UserMarkdownMessage.tsx` owns raw/expanded state. Styles live in
`markdown.module.css` (`@cortex/chat-markdown/styles`).
`components/format.tsx` retains `timeAgo` and a compact compatibility wrapper.
`components/format.test.js`, `packages/chat-markdown/src/markdown.test.tsx`,
`components/markdown/cortexMarkdown.test.tsx`,
`packages/chat-markdown/fixtures/messages.ts` and
`scripts/markdown/{run-renderer.mjs,renderer-harness.tsx}` provide the
`verify:chat-markdown` contract, mounted interaction, Mermaid render/fallback
coverage and streaming benchmark.
`scripts/markdown/{surface-fixtures.ts,surfaces-harness.tsx,verify-surfaces.mjs}`
provide `verify:chat-markdown:surfaces`: a real native popup IPC/controller/preload
run for all seven providers, plus reasoning, read-only child transcripts, result
previews and narrow-window/theme checks with deterministic transcript fixtures.


Session-open fast paths: `components/session-workspace/sessionOpenPreview.ts`
and `workerPageRequest.ts` share pending canonical GETs, with independent aborts
and no completed-response cache. `hooks/useSessionAuxiliaryReady.ts` latches
optional work after canonical paint/idle; `hooks/useSessionGoalRead.ts` owns the
goal metadata read formerly embedded in `openChat`. Checks live in
`scripts/verify-worker-page-request.ts` and
`scripts/session-transcripts/session-ready-regression.tsx`.
`scripts/electron-dev-diagnostics.cjs` and its `.test.js` observe bounded,
content-free exception diagnostics in the development Next process without
changing error handling. The existing opening preview helper
uses the assembled history first and a four-page/60-second opening-only fallback,
wired into `openChat`. `components/session-workspace/workerTranscriptHistoryCache.ts`
owns the bounded renderer history/cursor LRU and evicted loaded-range hints;
`useWorkerTranscriptPolling.ts` restores it with navigation ownership and
`lib/session-transcripts/poll-state.ts` stages range-complete replacements.
`scripts/verify-session-history-restore.ts` covers assembled-window restoration,
cursor exhaustion, append/truncation, navigation rejection and eviction backfill.
`components/chat/history/useStableHistoryArray.ts` stabilizes immutable turn
slices for the content-only memo boundaries in `composites/MessageRow.tsx`.
`useContinuousHistory.ts` starts bounded reads on upward approach to the top
and distinguishes anchor compensation from user scrolling. Worker polling gives
a queued older read priority after the current poll and commits its new cursor
before releasing that read. `scripts/session-transcripts/load-more-regression.tsx`
checks mounted bubble reuse, fresh export/index/content and queued cursor order
inside the existing renderer verifier. The same verifier's
`session-navigation-scroll-regression.tsx` proves cached and same-key history
reopens clear stale gestures and start at the transcript tail.
`components/session-workspace/hooks/useSessionOpenTiming.ts` owns development-
only readable/synced open measures. The worker's `pageFieldFromParsedRequest`
uses the page contract's `generationFor` directly rather than building a full
probe page. Polling recognizes typed revision-conflict errors and rebases one
older read while preserving navigation cancellation and requested coverage.
`lib/session-transcripts/context-tail.ts` reads bounded authoritative token facts
for Codex-format providers; `lib/engines/codex.ts` owns legacy fallback and the
context route skips full history when facts exist. `page-contract.ts` selects a
byte-bounded range with one size check/binary search; `worker-probe.ts` coalesces
identical in-flight page jobs with independent per-reader cancellation.

`lib/session-transcripts/open-tail-preview.ts` owns bounded, version-checked,
display-only Codex opening previews, called by `readSessionOpeningPreview` in
`page-service.ts` and the page GET's `preview=1` branch.
`scripts/verify-session-open-tail.ts` covers complete-turn previews, a bounded
standalone-text fallback for long active turns, and rejection of orphan results.
`lib/session-transcripts/claude-observation.ts` owns unchanged-file caching,
revision keys and read-only Claude busy/terminal observations used by
`lib/sessions.ts`. `lib/external-session-observation.ts` is the total provider
policy and external-busy error contract. The main workspace polls supported
local transcripts and keeps observation separate from owned stream controls.

`lib/session-transcripts/{cache-limits,response-cache,response-source}.ts`
owns cache-limit parsing, the process-wide raw JSON response LRU with a per-body
admission ceiling and cheap inactive-source validation for the legacy session GET.
`scripts/verify-session-response-cache.ts` covers shared bounds, LRU promotion,
configuration, response hits after parsed eviction, raw-byte fidelity, oversized
canonical bypass, selectors, mutation invalidation and live bypass.

`lib/session-transcripts/{jsonl-source,json-response}.ts` owns descriptor-backed
large Codex-format full reads and bounded JSON serialization.
`scripts/verify-session-memory-streaming.ts` checks exact canonical wire/source
parity and cancellation. `scripts/verify-session-transcript-worker-host.ts`
additionally checks idle retirement/restart without interrupting active/queued
jobs. Engine facades remain synchronous for turns/fork/export.

`scripts/install-support-runtime.mjs` owns staged release dependency activation,
reclamation and recovery. `scripts/verify-support-runtime-install.mjs` checks
upgrade/failure/source/symlink/lock/recovery. Messenger runtime and browser
provisioning remain owned by the separate App Store packages.

Shared app inference and readiness are owned by
`lib/appstore/ag-ui/{contract,runtime,transport}.ts`,
`lib/appstore/mcp-services.ts` and `lib/engines/installed-app-services.ts`.
`packages/app-sdk/ag-ui.{mjs,d.ts}` is the process-side client.
`scripts/verify-appstore-ag-ui.ts` and
`scripts/verify-appstore-mcp-services.ts` verify their shared contracts.

Vibe-Trading lives outside core in the sibling repository
`cortex-app-vibe-trading`. Its adapter, services, MCP shim, guide and
verification scripts belong to that package. See
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md) for pins and status.

Vibe's Hyperliquid implementation is app-owned at `cortex/hyperliquid/`, with
`cortex/hyperliquid.patch` and `cortex/apply-hyperliquid.py` binding its upstream
profile/service/mandate/portfolio glue. `cortex/hyperliquid-ui/` owns the account
picker; `cortex/cortex-ui/` owns provider readback; `cortex/full_api.py` owns MCP
dispatch and reconciliation. Its maintained contract is `docs/HYPERLIQUID.md`
in that sibling repo, verified by `scripts/verify-hyperliquid.py` and the real
App Store ladder. These files do not belong in the core connector registry.

