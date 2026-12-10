### Brain MCP contract

Shared build snapshots optionally include bounded `name`, `inputKind`
(`youtube`, `youtube-video`, `manual`, `media`) and `progress`
(`total`, `processed`, `succeeded`, `failed`). Transcript counters describe the
selected-source fetching stage, not overall compiler completion; failed sources
count as processed. UI discovery and MCP status read the same snapshot. Existing
phase/status fields remain authoritative; `completed` alone confirms publication.
Absent counters fall back to phase-only indeterminate presentation.
The window-global Brain observer reuses the original session-owned GET route;
there is no unscoped job API. Popup Open dispatches the existing
`cortex:open-session` event with the original provider/slug/sessionId and consumes
a matching Manager-open request after navigation. Missing background receipts or
403/404 stop observation with an unavailable notice, never a success result.

The first-party `cortex` MCP registers these tools in
`scripts/cortex-mcp/core-tools.mjs` and dispatches through the capability- and
active-turn-gated `POST /api/cortex-tools` to `lib/cortex-tools/brains.ts`:

| Tools | Inputs and behavior |
| --- | --- |
| `brain_list`, `brain_read` | List supports bounded `offset`/`limit`, `query`, `category`, `builtIn`; read accepts `id` and returns bounded profile/source metadata, excluding raw corpora. |
| `brain_update`, `brain_delete`, `brain_duplicate` | Update requires `id`, current `revision` and profile fields; stale revisions and immutable defaults fail. Duplicate accepts `id`, optional `name` and expected `revision`, and produces a new custom Brain. Delete removes a custom Brain and its pin. |
| `brain_avatar_get`, `brain_avatar_set` | Read returns safe relative display URL and image metadata. Set requires `id`, `mimeType`, `dataBase64`; decoded bytes must match JPEG/PNG/WebP signatures and fit 1 MiB. |
| `brain_selection_get`, `brain_selection_set` | Require explicit `provider`, `slug`, `conversationId`; set also requires `ref:null\|{id,revision}`. Shared `lib/perspectives/session.ts` proves canonical provider/home/session ownership and updates selection plus persistent display history. Get accepts `historyAfter`, `historyBefore`, `historyCursor`, `historyLimit` with the same bounded pagination as the session API. Non-null selections support Claude/Codex only and apply next turn. |
| `brain_preferences_get`, `brain_preferences_set` | Shared host preferences; set accepts ordered `pinnedIds` (at most 100 unique valid IDs), `view:list\|categories`, or both. |
| `brain_youtube_scan` | Legacy public channel catalog scan for `channelUrl`; no account/browser credentials. |
| `brain_editor_read` | ID-bound profile/file descriptors or one paged logical file. Optional revision/fileId/offset/limit; at most16KiB UTF-8 per page and128KiB serialized readback. Defaults and JSON metadata are read-only; no absolute paths. |
| `brain_editor_save` | Current revision plus allowlisted fileId/content; only compiled Markdown or an existing transcript. Publishes a source-aware revision, returning descriptors without a full transcript. The tool-specific escaped JSON envelope is1MiB; raw Markdown32KiB/transcript128KiB and aggregate source2MiB remain enforced. |
| `brain_youtube_resolve` | Resolve `{url}` for public channel or video input; returns `{source}` containing the same discriminated source as the HTTP resolver. Does not fetch a channel catalog for video input. |
| `brain_build_start`, `brain_rebuild_start` | Start requires stable `requestId`, `kind:youtube\|youtube-video\|manual`, categories and selected channel/video IDs or titled transcripts. Rebuild requires `id`, `requestId`, optional expected `revision` and selected `sourceIds` (1–20). More than20 saved sources requires explicit selection; the180,000-character aggregate budget and source minimum apply before enqueue. Saved source attribution is retained and output is a new Brain. |
| `brain_build_status`, `brain_build_cancel` | Status with `jobId` returns an `operation`; omitting it lists the owning session’s latest ten UI/MCP `operations` with compact metadata and no transcript text. Cancel requires `jobId` and returns the resulting `operation`. Only `completed` confirms a persisted Brain or a completed media transcript. Other states are `queued`, `running`, `failed`, `cancelled`. |
| `brain_media_transcribe` | Starts a job with stable `requestId` and explicit absolute `filePath` for a regular non-symlink file with a supported transcript/media extension. Paths are not confined to the project directory; use only a source file explicitly supplied or authorized by the user. Text input is bounded to 128 KiB, media to 25 MiB and returned text to 100 KiB; media is privately staged and cleaned after the fixed transcription scripts run. Poll/cancel with the same job tools; completed receipts contain `text`. |

Transport rejects unknown fields. The ordinary request limit remains 16 KiB;
only `brain_build_start` and `brain_avatar_set` accept up to 2 MiB;
`brain_update` accepts up to 256 KiB for bounded escaped Markdown, and
`brain_editor_save` accepts a tool-specific1MiB single-file envelope. The existing
128 KiB response ceiling remains. Delegated children receive only bounded Brain
read tools, never mutations or media/transcript execution. Build request IDs are
deduplicated within the owning session; a changed body conflicts. At most two
builds run concurrently, with a ten-minute timeout. Jobs share an owner key bound
to exact provider/home/session identity. An MCP-originated job retains the
originating active-turn lease and is cancelled when that turn ends. A UI-originated
job instead lasts for the server process/deadline, so closing Manage or reloading
the window does not cancel it. Either surface can discover and cancel its owned jobs.
Receipts are bounded process-memory state (100 entries; completed entries age
out after 24 hours), so worker/server restart can make a job unknown. Unknown
must not be treated as success or silently replayed.

`GET|POST|PATCH /api/session/[slug]/[sessionId]/perspective/builds?provider=<EngineKind>`
uses canonical scoped session ownership. GET returns `{operations}` (latest ten,
without media text), or `{operation}` when `jobId` is supplied. POST accepts the
existing build input plus stable `requestId`, bounded to 2 MiB, and returns
`202 {operation}`. PATCH accepts only `{jobId}` and cancels that session’s job.
Writes require the existing Brain loopback intent boundary. Snapshots include
`source:ui|mcp`, `kind:build|media`, status and phase. The manager polls once per
second, displays phases/errors and offers Cancel; completed jobs offer Use Brain.
Only a UI build initiated in the current mounted hook auto-selects on completion.
Recovered or MCP-started jobs never change the selection implicitly.

`GET|PUT /api/perspectives/preferences` reads/writes the shared host preferences;
PUT requires the existing Brain loopback intent boundary and accepts `pinnedIds`,
`view`, optional `migrateOnly`. Migration seeds only an absent file. MCP selection readback uses compact timeline identity/avatar metadata to preserve
the output budget. The renderer
polls shared preferences/library/selection every three seconds. Existing session
Brain routes delegate to the same `lib/perspectives/session.ts` functions as MCP.

This document maps the boundaries between the Cortex renderer, Next.js server, provider processes, Electron main process, and local sidecars. Read it before changing a route, stream event, preload API, or native-browser command.

