### ChatGPT / Codex web

`lib/codex-web.ts` reads Codex/ChatGPT auth from local Codex credentials and
uses ChatGPT private endpoints. Routes under `app/api/codex/` list/paginate,
read the active branch of a conversation tree, send with streaming, upload
attachments, proxy files, and transcribe voice.

`scripts/codex_send.py` preserves text from the initial assistant-message
snapshot as well as subsequent append/patch events. The first token may exist
only in that snapshot (for example the `<` in `<box>`); both new-chat replies
and streamed continuation must retain it. `python3 scripts/test_codex_send_stream.py`
replays the live-observed envelope with fake credentials and transport.
ChatGPT web transcripts (main view and sidechat) render ChatGPT reply markup;
local CLI rendering is unchanged. The conversation route first passes assistant
parts through `lib/chatgpt-markup/enrich.ts`. It first turns `content_references`
markers (`video`, `url`, `entity`, `file`, `grouped_webpages`) into components or
links, appends the file list (`file_navlist`) and sources (`sources_footnote`), turns
`genui` graph payloads into `<CortexGraph>`, replaces programmed sections
(`{@body}`, `{#each}`, state-bound or handler elements) with one
`<CortexInteractive>` notice (`template.ts`), and
adds a place list when named businesses carry coordinates. It also writes `Cite` sources,
`AsyncVideo` ids, `AsyncImage`/`AsyncImageGroup` pictures and the drawn fields of
`Link`, `LinkCard`, `FileCite`, `Rating` and `ProductCard` into the tags, and turns
`map_widget_v2` markers into `<MapWidgetV2>` before private-use markers are
stripped. Component data lives in
`model_dil_v2.appData.opGenui.componentResults`, keyed by opaque ids whose order
follows `model_dil_v2.constants`; images match on `image_search_query`, other
components by position only when every tag of that name has a result, then by
the chat's search results. `:::writing{title="…"}` … `:::` is parsed in the
renderer. `scripts/codex_send.py` strips markers from the stream, so videos, maps,
images and citations appear once the finished turn is read back.

`lib/web-artifacts/chatgpt-widgets.ts` preserves supported attached inline HTML
widgets from `metadata.content_references` instead of stripping them as citations.
The reader binds visualize paths or AppBlock IDs/bytes to that metadata and
projects per-message display markers; it never opens remote `/workspace` paths
on the local machine. The ChatGPT popup supplies only its own widget collection
to the Markdown boundary and best-effort hydrates metadata after a completed
send, preserving attachments and rejecting mismatched/aborted/stale replies.
The provider's transcript is not rewritten and CLI rendering is unchanged.

The reader walks parent links from `current_node`; iterating the raw mapping
would render abandoned edit branches. Thinking nodes are attached to the next
assistant answer, and image-generation tool nodes become assistant image rows.
Automation tool nodes with a `jawbone` payload become scheduled-task chips.
Current status is overlaid from ChatGPT's live automation list, and
`POST /api/codex/automation` proxies recurrence and pause/resume mutations;
these tasks remain entirely ChatGPT-owned.

**Locked chats.** `lib/codex-locked-chats.ts` replays ChatGPT's account-level
Lock chat (distinct from Cortex's local `lib/chat-lock/`). The server is
stateless: every call that touches the locked project carries
`chatgpt-project-id` (from `GET /backend-api/locked_chats/status`) and
`x-openai-locked-chats-pin: <PIN>`. Lock is `POST /backend-api/conversation/{id}/lock`,
unlock is `POST …/unlock_permanently`, locked titles come from
`GET /backend-api/gizmos/{project}/conversations` with the PIN header, and
`POST /backend-api/locked_chats/unlock {pin}` only verifies the PIN (Cortex does
it first so a wrong PIN is always `invalid_pin`). Locked chats 423 on read and are
absent from the recent list and both search endpoints even with the PIN. A
lock→unlock cycle also drops the chat from ChatGPT's search index for a while and
may change `is_starred` from `null` to `false`. `scripts/codex_api.py` forwards
only the allowlisted `chatgpt-project-id` / PIN headers (stdin payload, never
argv) and, when `rawErrors` is set, returns `status`/`code` so `CodexApiError`
can tell `invalid_pin` (401), `pin_locked` (429) and `locked_chat` (423) from an
expired login. Sending into a locked chat works the same way: `scripts/codex_send.py`
accepts `locked_project_id` / `locked_pin` on stdin and adds the two headers to its
`/backend-api/conversation…` calls only (proven in the 03-api-proof addendum).
Evidence: `plans/web-chat-lock/03-api-proof.md`. Verify with
`bun run verify:chatgpt-locked-chats` (fake transport, isolated HOME) and, against a
running Next server, `CORTEX_E2E_URL=<url> bun run verify:chatgpt-locked-chats-e2e`
(headless Chrome, every `/api/**` call mocked).

Native desktop scheduled turns are separate from remote provider automations.
Schedules manually attached to a local session persist a fixed
provider/slug/session/prompt tuple and invoke the existing-session route. New
Fresh Codex threads register Cortex-hosted `codex_app__list_projects` and
`codex_app__automation_update`; fresh Meta threads receive the equivalent
`cortex_app__list_projects` and `cortex_app__automation_update` tools so their
model context remains Meta-branded. Tool-created cron tasks save
cwd/model/reasoning and invoke the new-session route on every occurrence, so
each run becomes a separate rollout for its selected provider. The scheduler
does not add another provider kind or alter provider transcript formats.

