### MCP, graph, Git, usage, and integrations

App API 1.18 extends each `surfaces.mcp` declaration with optional
`activation`, `providers`, `startupTimeoutSec`, and `toolTimeoutSec`. Missing
values normalize to `installed`, every local provider, and no timeout override.
`activation:"session"` requires the app id in the host-derived enabled list;
renderer input cannot provide a command, path, environment, or uninstalled app.
Session PATCH accepts the REA-specific boolean `settings.rea`; new-session JSON
and multipart first-send accept `rea:true`. The server enables it only for typed
Claude/Codex/Meta/Local turns and passes `appMcps:["rea"]` internally; it is not
forwarded to web conversations, voice, HUD, Builder, or unsupported providers.
On Codex, a session-selected app MCP is a required dependency: `turn/start` is
held until app-server reports that server `ready`. A `failed` notification or
startup timeout terminates the turn as `app_mcp_failed` with the retained
diagnostic rather than exposing a partial tool inventory. Required app MCPs also
enable Code Mode so their deferred tools are present in the nested inventory.

App API 1.23 adds the `gmail:auto-reply` permission and three host methods,
`gmailAutoReply.status` (no params), `gmailAutoReply.control`
(`{action, rules?, provider?, source?, threadId?, messageId?}`, action `save | provider |
source | connect | enable | disable | check | resolve`) and `gmailAutoReply.threads`
(`{threadId?, limit?}`: the thread journal list, or one thread with excerpts;
`thread_not_found` 409). `resolve` only clears a held message's review flag. They serve only the first-party `gmail-auto-reply` add-on
(`thisiscortex/cortex-app-gmail-auto-reply`): another app id that declares the
permission is refused with `forbidden` (403). Status returns the same object as
`GET /api/gmail-auto-reply`; control runs through the same serialized runtime
queue as the route (`controlGmailAutoReply` in `lib/gmail-auto-reply/runtime.ts`).
Worker refusals keep their code (`gmail_disconnected`,
`gmail_send_permission_required`, `rules_required`, `invalid_rules`,
`invalid_provider`, `app_not_installed`, …) with HTTP 409. The bridge never
imports the runtime: the runtime registers itself in
`lib/gmail-auto-reply/control-registry.ts` when it loads (Cortex loads it at
boot), and a call before that answers `gmail_auto_reply_starting` (503). An
import edge from the bridge closed a module cycle through
`lib/chatgpt-web-app` that made Turbopack compile its index synchronously and
broke every Codex model listing. No token, Gmail API
call or message body crosses the bridge. A manifest that declares the
permission below `>=1.23` is refused (`manifest_gmail_auto_reply_api_range`).
The add-on itself asks for approval through the permission card before rules,
provider or enable; disable and reads need none.

App API 1.21 lets a window `openPath` refuse with `{error, code}` where
`code` is `docker_missing` or `docker_not_running`; the Store card then offers
Install Docker, or starts a stopped Docker itself, and retries Open (see the
surface route below). It is
also the first build whose host bridge keeps one grant per app across Next
route bundles and restarts a managed service holding a stale host token, which
`llm:invoke` apps with a long-lived control service depend on.

App API 1.20 supplies each app MCP with the normalized, host-owned
`CORTEX_PERMISSION_MODE` for its turn. It is never accepted from an app manifest
or renderer-provided environment. REA requires this contract for dependency
mutations: Plan, missing context and invalid modes cannot install dependencies.
The app adds `rea_dependency_inspect`, `rea_dependency_prepare`,
`rea_dependency_status` and `rea_dependency_cancel` alongside the unchanged
207 upstream tools. Prepare returns a durable job id; status distinguishes
ready/failed/blocked/cancelled and interrupted owners. Missing dependencies
guard the requested operation before target effects and advertise its prepare
action. There is no generic host shell/package-install bridge.

`GET /api/mcp?provider=antigravity` reads agy's native `mcp_config.json` and
returns configured names, transport and `unknown`/`disabled` status with
`removable:false`. It excludes commands, args, URLs and env/header values from
the DTO; this is configuration readback, not connection health. Antigravity
POST/DELETE and plugin mutations remain unsupported. `/api/skills` includes
the bundled `mcp-creator` metadata for Antigravity. Missing and blank config
return an empty list. An unreadable/malformed
Antigravity config returns a sanitized JSON error with HTTP 500.
`POST /api/user-mcps` also accepts `provider:'antigravity'`, calls `agy mcp add`
and verifies native command/args/env readback. DELETE unregisters that target
with `agy mcp remove` and verifies absence. Busy Antigravity temporary MCP
configuration rejects either mutation with HTTP 400 and a finish/stop/retry
message. This is limited to user-created stdio manifests; general native
`/api/mcp` POST/DELETE remain unsupported for Antigravity. The registration target
is distinct from Gemini CLI and does not require Desktop to be running.

