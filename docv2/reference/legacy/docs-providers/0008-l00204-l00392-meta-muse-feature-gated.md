## Meta Muse (feature-gated)

`meta` is a canonical local engine with API-key and Muse Code subscription
access modes. Existing installs stay in API-key mode. That mode uses the installed `codex app-server`
with Meta's Responses provider configuration and an isolated
`STATE_DIR/.meta-model-api/codex-home`; its rollout reader never traverses
normal `~/.codex`. The host-only loopback proxy is the sole holder of the Meta
bearer key. App-server, shell, and MCP child environments are scrubbed of
`MODEL_API_KEY`, `META_API_KEY`, and `CORTEX_META_MODEL_API_KEY`; they receive
only an ephemeral proxy capability. That capability can call only the exact
model-list and Responses paths; Responses requests require a reviewed Muse id
and JSON body. Each proxy generation independently caps concurrent requests,
request rate, and aggregate request/response bytes, and key rotation replaces
the generation. Upstream failure bodies are discarded and replaced with a
bounded human message plus stable local error code. Renderer routes that can
spend Meta quota or start Meta engine work require Cortex's loopback intent
boundary. This includes model catalogs, Council, new and continued sessions,
manual context compression, error repair, and realtime voice preparation/start;
rejected requests stop before Meta catalog or engine access.

For typed Meta sessions, Cortex's persisted Meta model/reasoning selection is
the source of truth. Session routes deliberately ignore a stale renderer model
payload before starting or continuing a turn, so the model saved in Settings is
the model sent to app-server. Cortex also supplies Meta-specific developer
instructions, so a Muse response does not misidentify the Codex app-server
transport harness as its provider or model.

The engine is selectable only when `CORTEX_META_MODEL_API=1` or after the user
has saved the Muse Code subscription choice, which persists across restarts
without the variable; API-key turns still require a configured key. API-key mode uses Codex's app-server streaming, approvals, Stop, steering,
goals, and compaction paths, and its capability bundle is shared with Codex so
the existing per-session/turn predicates attach Computer, Obsidian, CapForge,
CRM, Builder, Cortex Context/Browser, OpenMontage, AI Trader, Postiz, and the
provider-neutral `cortex_app` scheduling tools consistently. Meta
MCPs/plugins/skills are scoped
to its isolated home. Its normal typed sessions and scheduled tasks are
supported; WhatsApp, Cortex Reflex, fresh voice drafts, and AI Trader's own
inference-provider list stay explicitly unsupported.
The default-off Cortex-native Ponytail setting is not a provider plugin. When
enabled for a Meta conversation, its guarded guidance rides in the same
per-session app-server developer-instruction channel as other stable Cortex
guidance and follows the setting during durable realtime executor work.
Selecting the Meta tab while it is not ready is intentionally allowed so the
user can read history and open setup, but a rejected settings PATCH is not
treated as a saved default. When setup or sign-in refreshes Meta to ready,
Cortex persists `defaultProvider=meta` only if the current selection is still
Meta; a late refresh cannot switch a user who already moved to another provider.
The Meta app-server configuration writes an isolated, generated catalog for the
five reviewed Muse IDs (1.3, 1.3 Contributor, 1.2, 1.2 Contributor, 1.1)
and explicitly declares their 1,048,576-token context window. New turns and resumed older chats therefore do
not fall back to the smaller bundled Codex model metadata. The catalog keeps
`use_responses_lite` disabled because that transport is specific to the hosted
Codex/ChatGPT backend: Meta receives standard Responses requests with tool
declarations in the top-level `tools` field, never Codex's internal
`additional_tools` input item. It also keeps code-only tool mode and Codex's
multi-agent-v2 transport disabled: Muse receives ordinary function/namespace
tools instead of the unsupported `custom` exec tool, and `apply_patch` uses its
`exec_command` editing fallback because Codex 0.147 cannot load the standard
function variant from a custom model catalog and Meta rejects the freeform/
custom variant. Web search uses the text schema so app-server does not attach
the `search_content_types` field that Meta's endpoint rejects. Deferred
`tool_search` is disabled because Codex 0.147 emits a non-strict parameter
schema that Meta rejects; available MCP/function tools are declared directly.

Subscription mode starts the official `muse serve` CLI and uses its Muse
Session Protocol through `@muse-code/sdk`. Cortex removes Meta API-key
environment variables before spawning it and never copies Muse's login
credential. It also removes `ELECTRON_APP_APPROVAL_*` so the provider cannot
inherit native App Store approval/lifecycle authority. Muse Code owns the agent loop, sandbox, approvals, retained session,
and subscription quota. The host discovers reviewed models through the CLI's
`model/list` before allowing a turn; an optional recent `usage/read` observation
is displayed only as last-observed usage, not as an auth or billing gate.
The access preference is stored separately from the existing API key, so
switching modes preserves that key. Existing sessions continue on the backend
that created them regardless of the preference.

`muse-code-pool.ts` keeps one warm `muse serve` host per canonical binary, with
its process cwd in the OS temporary directory. Each session supplies its own
`workspaceRoot`; live concurrent-workspace checks proved that project rules
and shell cwd follow that root. Status/model probes pre-warm the same host used
by turns, so changing workspaces does not pay another launcher/handshake.
The pool routes notifications and
approval requests to the turn that owns each session id, rejects a second
concurrent turn on the same session, and drops a host whose process exits.
If Stop is not yet confirmed, Cortex reports `muse_stop_unconfirmed` and keeps
that session busy until terminal/exit proof; it never kills a shared host to
stop one workspace. Resuming an already active Muse session rejects before
model or turn mutation.
Hosts close five minutes after their last foreground lease (so Muse Code's own CLI can
reopen those sessions), after a successful sign-in, and on an access-mode
change. Native user `mcpServers` changes also recycle the host at the next
foreground lease; changing a Muse session's Computer opt-in retires the warm
host immediately after the settings write, while existing turns drain on their
original host. The next typed turn reloads that session with or without the
session-scoped `computer_control` MCP. Its CUA credentials travel through an
owner-only, one-use temporary handoff rather than Muse's durable session config;
Meta remains AX-only because it is not an image-capable provider. Muse's native
`muse skills install` and `muse mcp add --user` workflow is supported independently
of Cortex's core MCP bundle, which remains unavailable in subscription mode
apart from the separately scoped Computer Control and MCP-management servers.
Resume asks only for session metadata (`excludeItems`) because Cortex
renders its own projection. Quota reads only lease an existing warm host; they
never start a process or extend its idle lifetime. Muse's blocking goal/verify reminders review the
reply before `turn/completed`; the reply is already visible, and Cortex shows a
single "Muse Code is checking its work" activity row while they run. Those
reminders are Muse settings, not Cortex settings: a user can disable them with
`runtime_capabilities["plugin:<id>:reminder:<id>"].enabled = false` in Muse's
`settings.json`, which in a live test cut a trivial turn from 10–35s to 3–5s.

For Cortex-started subscription chats, Cortex writes a Codex-format read
projection under the isolated Meta rollout home. It records Muse's own tool
names (`bash`, `read_file`, `subagent_spawn`, …), reasoning summaries, and
`session/contextUsage` as `token_count` for the context meter (compaction
stays Muse-owned, so `canCompact` is false). Only a turn's last agent message
is its `final_answer`; earlier ones are `commentary` in their original order.
Live projection queues ordered MSP items by `item/started`, then fills them
from `item/completed`: a tool completing after a later answer keeps its earlier
position and complete arguments. Work genuinely started after the last answer
remains tool activity and does not demote that answer or empty the `done` reply;
retained-history repair uses the same classification. An incomplete queue at terminal completion
uses the existing retained-history repair path. Completed chat work remains in
the collapsed work/tool disclosure above the final answer.
Muse subagents appear as Cortex lifecycle cards alongside their original
spawn/wait/read tool calls. Native MSP `subagent` items take precedence; the
tested CLI currently exposes only tool JSON, whose parsing is isolated and
validated. Child session UUIDs come only from the parent's projection, and
the read-only drawer uses MSP `session/read` without resuming the child.
Inherited-context and nested-agent controls remain Codex-only. Ordinary tool
output is not projected (as for Codex). Muse's retained log remains
the resume authority; sessions started directly in Muse Code are not imported
into Cortex's Meta sidebar. The subscription backend supports typed turns,
streaming text/tool events, interactive approvals, Stop, and native steering
with Muse Code's own tools and project rules. Cortex-specific Codex-harness
MCPs/plugins/skills other than the session-scoped Computer Control and
MCP-management servers, plus goals, manual compaction, rename, and delete, are
not available for those sessions yet. Muse's structured `userInput` dialog is
disabled because Cortex's provider approval callback cannot return its answer
shape. Abnormal turns attempt a bounded, atomic projection repair from Muse's
retained history. A successful turn does not reread its full log. Repair keeps
the originator/header, refuses active or incomplete reads, and shares a writer
guard with live turns; failed repair preserves the existing projection.
Repair attributes models per turn using retained usage evidence or the original
projection, never the session's current model setting. Unknown or conflicting
historical models remain unlabelled; the projection explicitly clears the
shared parser's prior-model fallback for those rows.
Use `bun run repair:muse-code-projections <slug> <sessionId>` (or explicit
`--all`) for one-off repair of older projections, including obsolete
`muse_tool` names; set `CORTEX_PROJECT_DIR` to the intended state root.
`usage/read` is a last-observed quota fact,
not a guarantee of current billing. Each `muse serve` process observes usage
only from its own model calls, so Cortex reads its warm host, keeps the
newest reading in memory, and shows the 5-hour and weekly remaining percent
in the composer quota footer (stale once it ages, with details in its popover; hidden in API-key
mode); the setup status still hides observations older than ten minutes. The
user must use Muse Code's browser sign-in rather than its stored API-key login.
MSP does not expose the active credential source, so Cortex cannot verify the
billing method itself.

Meta setup takes its app/browser display names from the active product profile,
including the disabled-state and API-key copy. **Install Muse Code** runs the
fixed official Meta installer through the shared CLI lifecycle manager, with
estimated progress, bounded/redacted output, retry, and executable/version
readback before enabling sign-in. Closing and reopening setup reconnects to an
active installation. `MUSE_BIN` overrides and external installations are never
overwritten; active Meta turns block replacement. CLI version checks suppress the launcher's auto-update. The app resolves the vendor install directory without restarting
or changing shell startup files, including Windows' version-selected native
executable behind its `.cmd` shim. About → CLI updates also supports Muse.

Meta setup uses an app-owned device login flow, matching the Claude/Codex
Internal Browser workflow. `muse-code-login.ts` starts only `muse login` with
non-TTY pipes (the CLI polls without opening a system browser), captures only
the allowlisted `auth.meta.com/oauth/device/` challenge for the UI, and waits
for the provider process to finish. One process-wide active login is shared
across repeated starts; cancel/expiry terminates its owned process group, with
a bounded force-stop fallback. A completed login invalidates Meta's catalog.
If Muse 1.4.25 initially rejects the prior credential-bound catalog and reports
an empty bundled catalog, the next readiness/model probe closes the stale warm
host and starts one coalesced `--no-session-log` session with an explicit
reviewed model. This performs no model turn and leaves no Muse session; it only
lets Muse refresh its provider catalog before Cortex retries on a fresh host.
The renderer then closes the login browser and refreshes readiness. The login
controller remains mounted while the setup modal closes, so polling survives
the modal-to-browser transition. Credentials stay in Muse's own auth store.

The matrix below remains the compatibility reference for the six established
providers. Meta's shipped contract is the gated paragraph above; it must not be
silently inferred from a blank table column or from another provider's auth
state.

