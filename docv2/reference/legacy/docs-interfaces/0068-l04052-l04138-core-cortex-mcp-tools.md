### Core Cortex MCP tools

`POST /api/cortex-tools` uses the same launch capability, active approval-turn
binding, 16 KiB exact JSON envelope, no-store response and 128 KiB result ceiling
as the conversation MCP. The existing `cortex` stdio server exposes these 25
tools only while that authority exists:

- Knowledge: `knowledge_search`, `knowledge_neighbors`, `knowledge_graph_status`.
- Usage: `usage_summary`, `usage_sessions`, `quota_status`.
- CLI maintenance: `provider_cli_status`, `provider_cli_update`,
  `provider_cli_operation_status`, `provider_cli_update_cancel`.
- Session/UI: `session_rename` (`name` alone queues the current chat until its
  turn ends; otherwise exact `provider`,`slug`,`conversationId`
  are supplied together for an immediate inactive target), `session_pin`, `project_rename`,
  `session_draft_open` (workspace only, optional existing absolute cwd or exact
  `folderId` from `folder_list`; mutually exclusive). A folder target retains the
  sidebar group for first-send adoption and seeds an editable working directory.
- Sidebar: `folder_list` (`provider`, optional `offset`/`limit` ≤100),
  `folder_create` (`provider`,`cwd`, optional display `name`), `folder_rename`
  (`provider`,`folderId`,`name`), `folder_remove` (`provider`,`folderId`), and
  `session_move` (`provider`,`slug`,`conversationId`,`folderId`).
- App appearance: `font_size_get` and `font_size_set` (`size`: `small` 1×,
  `large` 1.08× default, `larger` 1.3×), the Settings popup's font scale. The
  tool saves `fontScale` in `settings.json` (authoritative, read back) and sends
  the private `apply_font_scale` sidebar command, which the root coordinator
  applies through a `cortex:font-scale` window event (`applied` in the receipt).
  Subagents may not call `font_size_set`.
- Folder color and category: `project_tag_list` (optional `provider`+`slug`
  adds that project's assignment), `project_appearance_set`
  (`provider`,`slug`, `color` `#rrggbb` and/or `tagId`; `null` clears, omitted keeps),
  `project_tag_create` (`name` ≤40, `color`), `project_tag_update`
  (`tagId`, `name`/`color`), `project_tag_delete` (`tagId`). They write the same
  `project-tags.json` store as the sidebar's "Color and tag" popover, keyed by
  the catalog project slug (as `project_rename`); `slug` must exist in the
  provider catalog (`project_not_found`). Writes are server-side and
  authoritative; a best-effort `refresh_tags` sidebar command makes the open
  workspace reread (`refreshed` in the receipt). Subagents may not call them.
- Tool discovery: `tooling_inventory`.
- Council: `council_preview`, `council_run`, `council_operation_status`,
  `council_cancel`.
- App maintenance: `cortex_update_status` (read-only; no restart authority).
- Storage (Settings › Storage for an agent; arguments are ids and tokens, never paths, and results carry no paths; unavailable to delegated subagents): `storage_usage` and `storage_models_list` (read-only), `storage_session_cleanup_preview` (read-only; provider is claude, codex, meta, local, grok or kimi; returns the single-use token), `storage_session_cleanup_run` (destructive; redeems that token for the same list, skipping sessions that woke up) and `storage_model_delete` (destructive; refuses a model an app or feature still uses unless `force`). Handler `lib/cortex-tools/storage.ts`, validation in `lib/cortex-tools/contract.ts`, verifier `scripts/verify-storage-tools.ts`.

Sidebar tools operate on the main desktop profile through the authenticated
IPv4-loopback session-open host's private `POST /sidebar`. No public renderer
write endpoint or second sidebar store is introduced. `sidebar-agent:request`
carries a request ID and a seven-second deadline; `sidebar-agent:result` accepts
receipts only from the captured main workspace webContents and its main frame.
The renderer uses the same localStorage mutation functions as drag/drop and
answers after persistence. Unavailable desktop returns `desktop_required`;
missing/invalid/late receipts are `sidebar_outcome_unknown`, never success or an
automatic retry. A missing listener times out; expired commands cannot mutate.
`folder_list` returns custom folders first, then native project IDs, with total
and nextOffset. `folder_create` creates one directory (parent must exist), or
registers an existing directory, and returns the saved group plus
`createdOnDisk`. If creation succeeds but registration is unconfirmed, the
`folder_registration_unknown` error explicitly reports that partial outcome.
Rename/remove target custom groups only; native labels use `project_rename`.
Remove never deletes directories or sessions. Move verifies the exact readable
provider catalog identity and same-provider target, rejects duplicate session
IDs, and returns `workingDirectoryChanged:false`; no provider files are moved.
These tools require the user's requested action, reuse active-turn capability
checks, and never send a first message or create paid provider work.
Current-chat rename records the request against the turn id and returns
`queued:true`. When a Cortex window owns the stream it also gets a bounded
`session_rename_request` event and shows the new title at once. After the turn
unregisters, the session POST route (durable or `/new`) applies the latest
queued name to the turn's final canonical identity through the same guard,
rename and catalog-refresh path as the sidebar route (409 guard results are
retried briefly), then streams `session_rename_applied` or
`session_rename_failed` if the window is still attached. Stop/error turns
still apply it; a new-session turn without a durable identity reports failure
instead of guessing a target, and a queued rename replaces the generated title. Exact target
rename behavior and reset support are unchanged. A delegated realtime-voice
approval ID cannot infer the owning text stream, so its name-only form returns
`current_session_unavailable` instead of targeting the voice executor by guess.

CLI updates and Council runs return session-owned in-memory receipts and always
wait for mandatory one-shot approval before dispatch. Only terminal success plus
the underlying executable/Council result readback is success. Cancel, denial,
foreign/expired receipt, Stop-before-dispatch and missing readback remain
distinct. CLI/Council failures freeze allowlisted local stages and enqueue
filtered Sentry metadata independently; prompts, answers, vendor output, paths,
commands and credentials are excluded. Session metadata tools are idempotent
display mutations with owner readback. Tool inventory is capped and strips MCP
commands/URLs/env and skill paths.

