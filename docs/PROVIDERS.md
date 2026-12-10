# Conversation providers and sources (legacy omnibus)

> Use [`../docv2/providers/README.md`](../docv2/providers/README.md) and the
> provider context matrix for maintained backend contracts.

## Session directory metadata

All seven local engines capture app-owned, write-once metadata for new and
resumed sessions; continuations and portable forks capture the child identity
when it becomes resumable. Native Codex Realtime also captures its durable
adoption/resume path. Directory resolution prefers that metadata and existing
fork target receipts, then provider-native metadata, then explicit cwd fields
in complete transcript records without a first-64-KiB cutoff. See
[Session metadata](SESSION_METADATA.md) for the engine-by-engine storage audit,
Windows drive/UNC handling and the distinction between a metadata capture time
and an external session's original creation date.

## Installed response styles

Response-style add-ons currently apply to ordinary typed Claude and Codex local
sessions. Codex refreshes resumed host guidance through its native developer-role
history channel. Kimi remains excluded because resumed instruction replacement
is not yet supported.

Codex app-server v2 may emit an `error` notification with `willRetry: true`
while it reconnects a response stream. Cortex keeps that turn pending until a
terminal `turn/completed` or non-retry error; Stop and the configured timeout
remain terminal. This prevents transient provider 503/WebSocket notices from
being reported as a false Cortex 502.

For a resumed Codex thread, Cortex appends the current host system guidance as
one native developer-role Responses item through `thread/inject_items` before
starting the next turn. This preserves the thread ID and leaves the normal
Cortex transcript reader's user/assistant rows unchanged, but it is provider
history and therefore adds input-token cost. If the selected app-server rejects
the native operation, Cortex fails the turn before model generation rather than
running stale host guidance.

Hidden per-turn context (the runtime-memory and surface-context blocks that the
session routes prepend to the prompt) does not stay in the Codex user row.
`runAppServerTurn` splits that leading prefix off with `splitHiddenTurnContext`
and sends it as a separate **user-role** item through `thread/inject_items`
immediately before `turn/start`, so `turn/start` carries only what the user
typed. The item is model-visible, but it sits outside any turn, so Codex's own
thread projection and title preview omit it, and the Codex app no longer shows
the Cortex wrapper as the user's message. It keeps the user trust tier; it is
never a developer item. An explicit RPC rejection falls back to the old inline
prompt. Closure, Stop, or timeout before the reply fails the turn rather than
risk delivering the context twice. Steering, `/goal` continuations, and
usage-limit continuation prompts carry no hidden prefix, so they inject nothing.
Claude, Grok, Kimi, Antigravity, and Meta Muse Code still receive the inline
prefix. Antigravity's normalized transcript reader strips the exact hidden
runtime/browser-memory envelope from `USER_INPUT` before producing a user row,
so Cortex titles, chat bubbles, portable forks, and normalized exports expose
only the user's visible request even for older `agy` transcripts that persisted
the inline wrapper. Raw provider JSONL export remains byte-for-byte provider
data.

Claude's CLI defaults to snapshotting the first system/developer guidance for a
conversation. When the selected binary advertises `--system-prompt-snapshot`,
Cortex passes it as `off` with host guidance, so resumed turns receive current
state such as a response-style Normal or uninstall transition without rewriting
the provider transcript. Cortex probes the selected binary's bounded `--help`
output and keys that result to executable identity/timestamps; older or
user-overridden binaries without the flag retain legacy append behavior and are
not claimed to support current-state replacement.

Claude typed turns request partial `stream-json` messages. Thinking text is
forwarded on `content_block_start`/`thinking_delta` with a message-scoped block
ID, so the renderer shows one growing reasoning row before block completion.
`content_block_stop` and the completed `assistant` snapshot do not replay it;
signature deltas remain private to the provider. Tool input still waits for
block stop so the tool card receives complete JSON. A transcript with only
tools has no reasoning text to display; its latest tool description remains
visible as progress above the collapsed tool group.

## Brains

Brain library creation accepts public channel URLs and individual watch/youtu.be/Shorts
URLs. Video-only creation fetches only the seed captions; channel discovery and
additional sources require explicit selection. This is input/creation support,
not a new provider qualification: typed Brain execution remains Claude/Codex only.


Brains currently use the same current-state host-guidance qualification
as response styles: ordinary typed Claude and Codex only. Cortex stores a
revisioned `{id, revision}` reference in the exact provider/home/session row and
re-reads the bounded `perspective.md` before every run. Codex receives it through
the native developer-role injection on resumes; supported Claude binaries use
`--system-prompt-snapshot off`. Selecting Normal sends a withdrawal marker so
old Cortex-managed guidance is not silently retained. YouTube/manual transcripts
are compiler input only; they are never promoted from untrusted source data into
provider authority. Selected guidance makes the persona the turn's simulated
first-person conversational identity, including meta questions about name,
background, strengths, beliefs and approach. It suppresses default provider
self-description unless the user explicitly asks about the runtime. Voice,
private memories, unsupported real-world actions and endorsement are never
fabricated. Transparency remains in Perspective Manage rather than being
prepended to ordinary identity answers. The persona label is normalized to one
line, rejects instruction-shaped content, and is JSON-delimited as untrusted
data before it enters compiler or provider guidance.

Brain management is exposed through first-party Cortex `brain_*` MCP tools;
management access does not qualify Brain prompt execution on additional providers.
Persistent Brain-change dividers are Cortex-owned presentation metadata from the
shared selection service. They are never appended to provider transcripts,
prompts or user-message arrays. Migration can recover only the selection history
still retained on disk, and an untimed legacy baseline does not assert a change
timestamp. Current-turn persona ownership and next-turn application are unchanged.
Selection tools require an explicit canonical provider/slug/conversation identity
and share the HTTP selection service, preserving provider-home isolation and
next-turn application. Metadata updates archive the prior profile revision, and
turn resolution and selection timelines read their exact referenced revision.
Build/rebuild jobs require the originating authorized turn to remain active;
ending it cancels unfinished compilation before publication. Receipts are
process-memory state and cannot prove success after restart. Media transcription
uses the existing fixed Codex/local Whisper scripts with bounded private staging;
source data remains untrusted. Live provider, transcription and packaged runtime
qualification must be recorded separately from fixture/contract checks.

## Native App Store skill packages

Codex native skill discovery also reads `~/.agents/skills`, in addition to its
existing `.codex` roots. This shared root is added only for Codex, not isolated
Meta/Local. Native skill caches invalidate after App Store lifecycle operations.
The Impeccable wrapper targets Claude/Codex native packages with full references
and launchers; it does not contribute MCP tools or configure project hooks.

## The critical distinction

Cortex has seven **local agent providers** and five additional **conversation
sources**. Only local providers implement `Engine` and participate in cwd-based
sessions, permission modes, goals, steering, per-session tools, and Git review.

```text
Local Engine providers: Claude | Codex | Meta Model API | Local | Antigravity | Grok | Kimi
Other UI sources:       Claude.ai | ChatGPT/Codex web | Gemini | Grok.com | Cowork
```

Do not use “provider” and “source” interchangeably in implementation code.

`@cortex/miniapp-cli-sdk` does not add an `EngineKind` or conversation source.
It is a standalone native-app client for the user's provider-owned Codex,
Claude, Muse Code (`meta`), Antigravity, Grok or Kimi CLI. Version 0.4
normalizes their different JSON/NDJSON streams without routing through a Cortex engine; it does not write
Cortex sessions, participate in Cortex approvals/goals/steering, or reuse
Cortex-managed API-key records. The native Mini App fixes provider, cwd and
sandbox outside renderer input and owns any UI/approval policy around
workspace-write. Codex, Claude and Muse Code default to an ephemeral one-shot;
Antigravity, Grok and Kimi default to persistent because their CLIs expose no
qualified no-session mode. Persistent mode creates and resumes the provider's normal transcript; Cortex therefore discovers it
through the same project/session scanner as a chat created in the provider CLI.
The SDK does not copy or register that transcript with Cortex. Local LLM is
intentionally outside this SDK version's qualified set because it is not a
provider-owned external CLI/auth/session contract.
Codex sessions retain the provider's single-writer invariant. SDK conflicts are
reported as `session_busy`; after Cortex completes a turn on an externally
originated `codex_exec` thread it releases the idle app-server writer so control
can return to the Mini App.

### WhatsApp provider execution

WhatsApp Auto Reply and Accountant support Claude, Codex, Grok, Antigravity,
and Muse Code subscription. Claude/Codex retain their worker-owned restricted
CLI paths. The other three use the host-owned messenger broker and receive no
renderer/session-route authority: Grok runs with a strict sandbox, an explicit
read-only or company-file toolset, no memory/web/subagents/MCP, and a required
strict sandbox receipt; Antigravity runs through sandboxed ACP and every
permission request is denied except a canonical company-file path inside the
exact workspace; Muse uses separate `messenger-contact`/`messenger-company`
hosts with managed permission profiles, foreign personal context, shell, web,
reminders and user-input disabled. The `meta` WhatsApp choice means Muse
subscription only and refuses API-key fallback. Local and Kimi have no
messenger execution profile. See
[the locked cross-provider plan](../plans/whatsapp-cross-provider-agents/README.md).

CapForge is a product tool boundary, not an eighth `EngineKind`. All local
providers expose the same per-session composer opt-in, which defaults to off.
An opted-out session receives no Cortex-owned CapForge system prompt, MCP
registration, or behavior change. An opted-in typed or delegated realtime turn
receives one fresh host capability and the fixed CapForge job, transcript,
editor, playback, probe, and subtitle-export tools. The capability is bound to the exact local
session, turn, and loopback origin, is normally revoked at the terminal turn
boundary, and has a bounded crash-expiry fallback. Only job IDs and cursors
returned through the capability become readable; local source paths are removed
from provider results.

Every provider mutation enters Cortex's existing turn-scoped approval registry.
Media creation and subtitle export grant only the exact approved source file or
output directory for that call; editor/playback commands use an exact UI-state
revision and one host-generated command identity. A provider cannot mint a
session/job/path/approval capability, choose a CLI executable, daemon method,
endpoint, environment, or shell command, or turn Codex Realtime on. The daemon can
construct the managed `SafeManagedExecutionRuntime` only from the complete
install root/execution-manifest path/install-owned SHA-256 triplet verified and
passed by Electron. Python hashes the exact manifest bytes it parses before it
accepts any self-declared artifact path or digest; a coherent managed fixture
advertises `jobExecutionAvailable: true`. The checked-in r8 Apple Silicon
descriptor provisions that active install; packaged Cortex still fails closed
before daemon start if its qualification or identity checks fail. WhisperX remains canonical independently
of every provider login; Codex Realtime can only be a fresh, explicit per-job,
remote-audio-approved non-canonical draft.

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

## Established-provider matrix

| Capability | Claude | Codex | Local | Antigravity | Grok | Kimi |
| --- | --- | --- | --- | --- | --- | --- |
| Engine adapter | `lib/engines/claude.ts` | `lib/engines/codex.ts` | `lib/engines/local.ts` | `lib/engines/antigravity.ts` | `lib/engines/grok.ts` | `lib/engines/kimi.ts` |
| Turn transport | Claude CLI `stream-json` | Codex app-server JSON-RPC | Local model adapter + isolated Codex app-server | `agy` CLI | Grok ACP resident process, with CLI fallback/support code | Kimi ACP resident process, with CLI/support code |
| Transcript readback | `~/.claude/projects/<slug>/*.jsonl` | `~/.codex/sessions/**/rollout-*.jsonl[.zst]` | `.local-llm/codex-home/sessions/**/rollout-*` | `agy` JSONL plus imported Antigravity/IDE stores | `~/.grok/sessions/**/*.jsonl` | `~/.kimi/sessions/**/{wire,context}.jsonl` |
| Auth/setup | Claude CLI auth status/login | Codex CLI auth status/login | Configured reachable OpenAI-compatible endpoint | `agy` installed and signed in | Grok Build CLI installed and signed in | Kimi Code CLI installed and signed in |
| CLI lifecycle | Manual version check; managed install/update | Manual version check; managed install/update | Uses Codex's managed executable and update lock | Manual version check; managed install/update | Manual version check; managed install/update | Managed install/update via `uv tool install/upgrade kimi-cli` |
| Live model catalog | Claude `/config` probing; pinned Opus 5.5 accompanies reported Opus, with a curated fallback if probing fails | `codex debug models` | endpoint `/v1/models` cache | `agy models` | Grok CLI model list | Kimi ACP session model list |
| Live voice | Realtime-first on an existing session or fresh Claude draft through the Codex speech relay; local Whisper + TTS fallback | Realtime-first on an existing session or fresh Codex draft through the Codex speech relay; local Whisper + TTS fallback | Realtime-first on an existing session through the Codex speech relay; local fallback | Realtime-first on a writable existing session or fresh Antigravity draft through the Codex speech relay; local fallback | Realtime-first on an existing session or fresh Grok draft through the Codex speech relay; local fallback | Realtime-first on an existing session through the Codex speech relay; local fallback |
| Reasoning control | `--effort` | app-server config | Codex harness value; endpoint support varies | embedded in model name | CLI/ACP reasoning setting | encoded in the selected model ID |
| Native Ponytail guidance | Per-session `--append-system-prompt` | Per-session app-server developer instructions | Per-session isolated app-server developer instructions | Per-turn hidden rules context | Per-session `--rules`/ACP rules metadata | Unsupported until resumed ACP sessions can replace developer instructions |
| Default/Plan/Approve all/Full access | Hook; Approve all hook-allows; Full uses `--dangerously-skip-permissions` | `on-request` for Default/Plan/Approve all (Cortex's approval registry accepts every Approve all request; Codex's `never` would decline approval-gated MCP tools such as `browser_navigate`), `never` only for Full, plus read-only/workspace-write/danger-full-access app-server policy | Same canonical app-server mapping in the isolated harness | Plan is read-only; agent mode already skips prompts and remains provider-managed | Plan uses native planning; agent mode already auto-approves and remains provider-managed | Native callbacks for Default/Plan; `autoApprove` for Approve all/Full; provider sandbox may not distinguish the latter two |
| `/goal` | Native Claude command path with Cortex status mirror | Native app-server goal API, fallback store | Native app-server goal API in isolated home | Cortex evaluator/store fallback | Cortex evaluator/store fallback | Cortex evaluator/store fallback |
| Steering while running | controlled interrupt/resume | native `turn/steer` | No | controlled interrupt/resume after resumable ID | native ACP cancel + prompt | native ACP cancel + prompt |
| Stop | Yes | Yes | Yes | Yes | Yes | Yes |
| Manual context compression | Verified CLI command | Native app-server RPC | Native app-server RPC through isolated harness | Unsupported; no verified command | ACP `/compact` command | ACP `/compact` command |
| Computer toggle | Injected MCP | Injected app-server MCP config | Injected app-server MCP config | Temporary `mcp_config.json` entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Obsidian toggle | Session `--plugin-dir` skills + vault guidance | `CODEX_HOME` skills, sandbox network access, vault guidance | Not currently wired by Local engine | Not centrally supported | Not centrally supported | Not centrally supported |
| REA session opt-in (0.1 beta) | Session MCP; verified JADX 0.7.1 + Apktool 2.12.1, managed JDK 21 fallback, discovered ADB/browser | Required app-server MCP; model turn waits for `ready`; 30 s startup / 450 s tool timeout; managed toolchain env | Required isolated app-server MCP with the same readiness, timeout and managed toolchain policy | Not yet qualified | Not yet qualified | Not yet qualified |
| Installed AI Trader app | Injected product MCP | Injected app-server MCP config | Injected app-server MCP config | Temporary `mcp_config.json` entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Installed Web3 Accountant app | Injected read-only `web3_accountant` MCP | Injected app-server MCP config | Injected app-server MCP config | Temporary `mcp_config.json` entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Installed W3I Auction app | Injected `w3i-auction` MCP: reads plus unsigned prepared calldata, no signing or submission | Injected app-server MCP config | Injected app-server MCP config | Temporary `mcp_config.json` entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Installed W3I One Tap Sell app | Injected read-only `w3i-one-tap-sell` MCP | Injected app-server MCP config | Injected app-server MCP config | Temporary `mcp_config.json` entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Installed Comp AI CRM | Session-leased MCP config, per-turn capability | Turn-capability app-server config | Turn-capability app-server config | Temporary `mcp_config.json` entry with exact restore | Temporary Grok TOML entry with exact restore | Per-session ACP MCP injection |
| Builder assistant | Auto in the Builder Develop workspace; otherwise explicit turn-scoped MCP | Auto in the Builder Develop workspace; otherwise explicit app-server MCP config | Auto in the Builder Develop workspace; otherwise explicit isolated app-server MCP config | Auto in the Builder Develop workspace; otherwise temporary `agy` MCP config entry | Auto in the Builder Develop workspace; otherwise temporary Grok TOML entry | Auto in the Builder Develop workspace; otherwise per-session ACP MCP injection |
| Capability guide reader | Turn-scoped read-only MCP | App-server MCP config | Isolated app-server MCP config | Temporary `agy` MCP config entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Cortex host actions | Session-leased `cortex` MCP | App-server MCP config | Isolated app-server MCP config | Temporary `agy` MCP config entry | Temporary Grok TOML entry | Per-session ACP MCP injection |
| Attached iOS Simulator | Conditional turn-scoped Cortex MCP tools; non-Plan workspace turns add approval-gated build/run | Conditional app-server Cortex MCP config with the same one-use host approval | Conditional isolated app-server config with the same one-use host approval | Conditional temporary `agy` Cortex MCP entry with the same one-use host approval | Conditional temporary Grok Cortex MCP entry with the same one-use host approval | Conditional per-session Cortex ACP injection with the same one-use host approval |
| Attached Android Emulator | Conditional turn-scoped Cortex MCP tools; non-Plan workspace turns add approved Gradle build/run | Conditional app-server Cortex MCP config | Conditional isolated app-server config | Conditional temporary `agy` Cortex MCP entry | Conditional temporary Grok Cortex MCP entry | Conditional per-session Cortex ACP injection |
| Chrome DevTools target: isolated | Upstream App Store MCP config | App-server MCP config | Isolated app-server MCP config | Temporary `agy` MCP config entry with exact restore | Temporary Grok TOML entry with exact restore | Per-session ACP MCP injection |
| Chrome DevTools target: Cortex Browser | First-party `cortex` MCP DevTools extension | App-server `cortex` config | Isolated app-server `cortex` config | Temporary `agy` Cortex MCP entry | Temporary Grok Cortex MCP entry | Per-session Cortex ACP MCP injection |
| CapForge session opt-in | Fresh turn-scoped approval-gated MCP | Fresh app-server MCP config | Fresh isolated app-server MCP config | Fresh temporary `agy` MCP config entry | Fresh temporary Grok TOML entry | Fresh per-session ACP MCP injection |
| Local Concierge foundation (explicit flags only) | Session-leased `local_concierge` MCP, per-turn capability | Fresh app-server MCP config | Fresh isolated app-server MCP config | Fresh temporary `agy` MCP config entry | Fresh temporary Grok TOML entry | Fresh per-session ACP MCP injection |
| Installed Skool Social | Product-gated `skool` MCP on the Cortex surface; outbound starts disabled in Store settings | Fresh app-server MCP config | Fresh isolated app-server MCP config | Not currently wired | Not currently wired | Not currently wired |
| Central MCP/plugin manager | Claude CLI | Codex CLI | Uses Codex manager surface in UI, but local turns use isolated config | Read-only configured MCPs + My MCPs; no plugin manager | No | No |

The Codex manager joins configured servers with the installed plugin inventory.
Plugin-owned rows are attributed to their plugin, missing stdio executables or
scripts are omitted, and uninstall delegates removal of plugin contributions to
Codex. Independent registrations are preserved even when their names match.
Independently configured HTTP servers and runnable user MCPs
remain visible. App Store helpers are contributed only while their owning
product is installed.

Directory checks the target of a plain `env` launcher. An HTTP URL's tracking
parameters do not establish plugin ownership. Claude shows configured servers
outside its connector catalog, and Antigravity treats blank config as empty.

Packaged Cortex retries legacy MCP migration on startup, including after an
update. It removes global Computer Control registrations only when the legacy
installer's Node command, managed script path and environment match. For
Codex, it also removes a leftover managed Dopamine plugin when the uninstall
receipt and exact local marketplace identify it. The migration verifies
removal through provider readback and preserves unrelated registrations,
including same-name entries.

AI Trader's Directory row and turn launcher require its native package evidence.
Comp AI CRM attaches its provider MCP only after its install receipt verifies.
Use the App Store for initial CRM installation.

Typed Codex and Meta API-key runners must forward the session's `appMcps`
selection into `codexHarnessCapabilities`; receiving the setting at the route
alone does not activate REA. The session MCP regression check covers this
engine boundary as well as the app-server readiness and failure gates.
App API 1.20 app MCP specs receive the current host permission mode from every
provider runner. REA's four additive dependency tools require that context;
Plan is non-mutating. Its bootstrap no longer downloads optional toolchains
inside the MCP startup timeout: task preparation returns a job id, reports
progress and configures a lazily started upstream worker after real probes.
This source contract does not by itself qualify physical Windows dependency
installation or every provider's live auto-install behavior.

Simulator injection has physical resumed-turn proof for Claude and Codex:
each called the conditional status and screenshot tools against the same
attached iPhone 18 Pro and returned a native JPEG result. Local, Meta,
Antigravity, Grok and Kimi have configuration/verifier coverage but still need
their own real-turn matrix before equivalent release claims. Cortex MCP
capabilities reach every provider through a 60-second owner-only handoff that is
consumed and unlinked before the server starts; bearer values are not serialized
into provider argv or temporary MCP configuration.
| Delete transcript | Yes | Yes | Yes | No engine delete | Yes | Yes |
| Usage dashboard | Yes | Yes | No | Yes | No | No |

My MCPs additionally registers user-created stdio servers with an independently
installed Gemini CLI, using explicit user scope and `~/.gemini/settings.json`
(or `$GEMINI_CLI_HOME/.gemini/settings.json`). This target does not implement
`EngineKind` and does not add tools to Gemini web conversations. Registration
requires matching persisted command/args/env; removal must disappear from the
config before Cortex removes the server folder. See FEATURES §19 for the
Gemini CLI env-value limitation.

Antigravity user-created MCP registration uses the installed `agy` CLI and its
native `~/.gemini/config/mcp_config.json`, with command/args/env readback. The
Antigravity My MCPs view shows this target in place of Gemini CLI. It needs no
Gemini CLI installation and no running Desktop. Host mutations are refused while
temporary turn injection owns or queues for the shared configuration lock.

The table describes the current code, including asymmetries. Before expanding a
capability, trace both the engine and UI eligibility checks; changing only one
layer creates misleading controls or unprotected direct API paths.

All seven local engines feed the same metadata-only sidebar projection. The
initial project-head response contains at most five durable sessions per visible
project, and project-bound Load more reads the next five from the same leased
catalog generation. This paging does not change provider resume/delete
authority, does not write provider files, and does not turn partial catalog
coverage into a completeness claim. Project pins are Cortex-only display state;
web sources and Cowork remain outside this contract.

The first-party `cortex` MCP advertises six `appstore_*` lifecycle/discovery
tools only when the host supplies both its capability and an approval turn ID.
They reuse existing Cortex/Context provider wiring, including an authorized
durable voice executor; the speech relay itself has no installation authority.
This covers the seven engine adapters' existing Cortex-MCP paths, with Meta
API-key mode only: Muse Code subscription still does not receive that bundle.
New app tools become available through the ordinary installed-app registry on
subsequent provider processes/turns, not by rewriting a running MCP table.

The same host/approval-turn condition exposes twelve conversation tools for
search/history, normalized transcript/subagent reads, portable fork preparation
and state, web conversation import, pending merge operations/readback, and exact
local-session opening in the workspace or regular popup. `session_open` accepts
only provider/slug/session identity and never sends or resumes a turn. They
reuse the existing Cortex-MCP wiring and remain unavailable in Muse subscription
mode. Local read/fork source identities use the canonical seven-provider union;
web sources and Cowork remain separate from engines. Import accepts only the
four sources declared by `lib/ui-conversation-sources.ts`. No provider transcript,
CLI configuration or running tool table is rewritten by these tools. See
`INTERFACES.md` for source coverage, pagination, exact approval and operation
receipt semantics; `bun run verify:conversation-mcp` exercises the boundary with
real isolated fork/merge/archive stores and mocked provider acquisition.

`chrome_devtools` is a global App Store install rather than a per-session
provider setting. The shared installed-app registry gives every local engine
the same Cortex wrapper; providers receive neither an arbitrary executable nor
browser flags. The wrapper loads only the exact installed 1.8.0 package and
forces isolated headless Chrome, telemetry/CrUX/update-check opt-out, network
header redaction, bounded screenshots, and normal MCP root enforcement. It does
not replace the separate `cortex` Internal Browser MCP. Existing provider
processes can retain their loaded MCP table after uninstall; subsequent
processes/turns omit it once the installed flag and dependency tree are gone.

Both typed session routes and the realtime durable-executor path append stable,
server-owned workspace guidance for every cwd-backed local provider turn. The
resolved absolute cwd is the default project target, so agents inspect and act
there instead of asking the user to identify the project again; they ask only
when inspection leaves a materially important ambiguity. This guidance uses
each provider's native system/developer-instruction channel and is not added to
the visible user message.

Realtime voice has one executor boundary for every `EngineKind`. Each directly
resumable provider session, including ordinary Codex threads, remains the
durable executor and creates a fresh, non-persisted Codex thread for speech
only. The durable executor passes its host-owned approval turn and workspace to
the Cortex MCP, enabling approved browser script injection and workspace uploads
without requiring the Chrome DevTools add-on. That relay thread is configured `read-only`/`never`, uses an
empty process-owned cwd, removes inherited MCPs, and inherits only an explicit
runtime environment allowlist. These controls block writes and inherited-server
side effects, but do not create an OS filesystem-read boundary; developer policy
routes read/work requests through the one host tool,
`cortex_relay.execute_task`. Current-session history questions use the separate
read-only `cortex_relay.read_session` tool, which accepts only the question and
reads the server-bound provider/slug/session transcript without acquiring a turn
lease or resuming the provider.

Voice resolves an existing chat by exact provider/session metadata, rather than
requiring every member of its project group to share a cwd. Provider membership,
validated catalog membership or the exact resolved-directory slug can establish
a sidebar alias; unrelated project slugs remain rejected. The host normalizes
the voice executor slug before history/prewarm/work. A missing or inaccessible
session produces its concrete identity error, never a local-model setup prompt.
Large compressed Codex rollouts are decoded into an owner-only temporary file
and parsed in re-iterable passes, with decoder timeout, archive revision checks
and guaranteed scratch cleanup. The legacy 64 MiB stdout limit does not govern
this parser; the provider archive remains unchanged.

For an existing provider session, including Codex, startup seeds the fresh speech
relay with an at-most-8,000-JavaScript-string-unit read-only orientation packet: up to four recent
visible user rows and four recent visible assistant/final rows from that exact
validated transcript. A developer marker labels those role-bearing items as
untrusted historical data with no tool authority. The relay may use the excerpt
to answer high-level questions such as what the current conversation is working
on and to resolve vague references; exact or older recall still uses
`read_session`. On a cold cache the packet also reserves bounded early task
orientation and spends remaining space on up to 24 older rows, prioritizing
human corrections before assistant finals. The existing nine-item/8,000-unit
budget is unchanged. Read-only recall similarly backfills spare space within
10,000 units so cross-language queries do not lose a correction solely through
weak token overlap; chronological evidence, including superseded facts, remains
explicit. Foreground-session prewarm may prepare an evidence-linked semantic
summary through the existing tool-disabled, ephemeral Codex structured inference
adapter. Opening voice never waits for inference: only a matching transcript
revision's cached summary is included. The summary is at most 4,000 string units
inside the same 8,000-unit packet, not an additional allocation. The process cache
is capped at 32 conversation identities, expires after ten minutes and excludes
encrypted chats. Generation is serialized, has a 30-second abort deadline and
falls back to excerpts. Set `CORTEX_VOICE_STARTUP_MEMORY=0` to disable generation
and inclusion. This is startup memory only: summaries are not appended to an
ongoing call. Fresh drafts, isolated phone calls, other sessions, tool payloads
and hidden reasoning are not summary sources. Derived memory never compacts the
durable provider thread and cannot authorize execution or establish live state.

The host validates the thread/tool/request,
de-duplicates by native relay turn plus spoken-utterance sequence, retains settled keys for ten minutes in a bounded
256-entry map, and routes work through the controlled-turn runner shared with
typed work. `cortex_relay.control_task` provides explicit durable-work status,
Stop, and steering; every non-control handoff received while busy enters an
active-plus-one-pending serialized pump instead of using language keywords to
interrupt a possibly mutating turn. Its `stop` action aborts only durable work,
while the separate no-argument `cortex_relay.end_call` tool schedules ordinary
call-level teardown after its response is written and works even when the
executor is idle. `cortex_relay.voice_audio` directly accepts only microphone
Mute, output Deaf, and output Undeaf; it intentionally cannot unmute the
microphone. The realtime model performs this semantic selection in any spoken
language. Host code never maps phrases, regexes, or language-specific keyword
tables to these actions. Successful and terminal executor results
are returned with their relay `callId`/`turnId`. A model-originated dynamic-tool
response is delivered once; appending the same result again during speech can
duplicate the answer or merge it into a suppressed preamble. Host-only
fresh-draft/HUD dispatches still append a tagged result because they have no
dynamic-tool response, unless a coalesced model call owns delivery. Recall-only
follow-ups retain the tool result in the speech thread while refreshes and new
work cross the executor boundary again. If an older task completes after a newer
non-work question, a deduplicated `[BACKEND] TASK_COMPLETED` notice may restore
completion narration. It quotes the result as untrusted data, gives native
narration a four-second grace, waits for an idle speech boundary, expires after
five minutes, and is cancelled by Stop/close or newer executor work. Recall here means only repeating, shortening,
translating, or restating facts fully contained in that result. A question about
the current session's earlier turns uses the bounded query-aware read-only
transcript packet; a file, code, live-state, other-session, or unstated external
detail request goes to the durable provider executor. Older call results
cannot supply direct recall. If an incorrectly routed executor call is rejected
with a verified external-open/running code before work begins, the host returns
structured `session_busy` metadata plus the same bounded read-only packet; it
never claims the action ran. This shared policy is sent both as Codex relay
developer instructions and in the separate Realtime speech prompt; the latter
must not rely on inheriting the former. The complete operational/personality
policy is also seeded as a developer `initialItems` item because v3 speech does
not consistently apply the separate prompt. Current provider orientation follows
prior spoken continuity, with exact duplicate role/text rows removed, so typed
corrections since the last call take precedence. Local voice, the speech prompt, relay
instructions, durable executor and live personality updates share a
communication policy that prohibits unsolicited request restatement and generic
acknowledgements, including before delegation. The requested action and invoking
the relay are not executor progress. In host-progress mode, the speech model
delegates silently and waits for the result while the host owns progress speech.
Ordinary WebRTC playback preserves complete native speech and forwards every
native assistant transcript chunk. It does not mute gain or the audio element
on delegation, host progress, or result metadata. Those event/media streams are
not word-aligned: a quick read-only result can otherwise reopen in the middle
of a preamble and expose only its final syllable. Verbosity/no-filler policy
belongs to generation; if the model still emits a preface, it is played whole.
Explicit user Deaf remains authoritative in both raw and Jarvis DSP modes.
Phone media retains its independent call gates.

The optional pre-result nonce acknowledgement remains server-side compatibility
for older clients. Current ordinary clients do not advertise or wait on it;
result/control metadata is observational and never cuts native audio.

The ordinary client checks turn health once per second. Input endpoint and
missing-reply checks wait 20 seconds; an unadmitted router waits 60 seconds.
Two quiet capture samples at least 750 ms apart must agree before diagnosis;
RTP deltas distinguish a stopped sender from a live sender awaiting endpointing.
An ended input track is direct capture-loss evidence. Mute, Deaf, the recovery
notice guard and all active/queued executor calls inhibit automatic recovery.
The host independently and atomically rejects recovery while work is active or
ASR is recent. Accepted recovery rebuilds speech through the composer reconnect
path, preserving persona, manual audio controls and canonical chat identity,
with at most three recoveries per user-started call. It never repeats an unfinished
instruction or silently changes to local TTS. A fixed EN/VI cue seals input
through a seven-second tail without changing manual Mute; Stop cancels it.

Unrelated device notifications do not reacquire a healthy microphone. Actual
default-device changes can replace it; reused sender tracks stay alive, new
tracks inherit Mute before attachment, and rejected or late replacements are
stopped. Stop immediately ends pending captures. Physical unplug/platform
qualification remains separate from the local WebRTC ownership test.

Ordinary routing requests use low reasoning only when the advertised router
model supports it; otherwise they retain its provider default. This does not
change the durable executor model/reasoning selected in the chat. Native
executor and business-call routes retain their independent settings.

The routing thread has a stricter boundary than the speech interface: once
speech delegates a request, the routing thread must invoke a host tool even if
it remembers the answer. Historical/session facts use `read_session`; work and
other delegated conversation use `execute_task`; call controls keep their own
tools. A standalone routing-thread answer otherwise leaves playback waiting for
host confirmation. Handoff receipt does not overwrite normalized transcript
lifecycle timestamps; an unfinished utterance N+1 must retain its own sequence
until its delayed final transcript arrives.

Several spoken requests can share one native app-server turn while a tool is
pending. They receive distinct idempotency and controlled-turn/lease identities;
only retries within the same spoken request coalesce. Otherwise a new queued
request can incorrectly receive the previous request's result without running.
Actual executor milestones become PROGRESS items; waiting,
thinking and repeated activity do not. Any progress is obsolete once its call
returns a result. Tool discovery can announce its start, but success claims
require a verified result.
A confirmation or denial that authorizes a pending
approval or proposed action is new work, not recall, and must cross that same
boundary; the speech relay cannot claim completion before the executor result.
Builder-enabled voice turns also receive the same `CORTEX_BUILDER_SYSTEM_PROMPT`
used by typed turns, so the five-minute, exact-target confirmation contracts for
publishing and the destructive fixed-repository source clean are not lost at
the speech-to-executor boundary. Requests to run the Cortex Electron development
app route through Builder's fixed `run_electron_dev` tool and its status/stop
companions. The tool selects and reports a free loopback port, so providers must
not ask the user to stop an existing Cortex instance or replace that contract with shell, terminal,
Computer, or macOS application-launch actions.
The speech model owns the single final result
utterance; the host's finishing progress milestone is never spoken. A shared mandatory response policy defaults to one or two natural sentences,
at most 40 words, with action before speech and no request echo or plan.
Explicit detail/reading requests and necessary warnings or approvals can expand
it. The host repeats this policy at startup, personality changes and each tagged
relay result; optional skills and custom tone cannot remove it. Local voice
reads only the provider's canonical completed reply, while commentary/deltas
continue to render visually. Executor permission mode, approval routing,
Computer/Obsidian session toggles, cancellation, and provider transcript
ownership follow the ordinary engine boundary; model/reasoning still use the
provider-specific low-latency voice resolver, except narrowly detected multi-
source browser research uses the session-quality model and requires explicit
source/URL/date provenance plus disclosure of failed or unverified sources.
Live-data requests reread their source when the entity/asset/source changes.
Relay progress exposes bounded,
changed sanitized activity plus optional host speech,
never raw paths, arguments, provider output, or reasoning, and preserves provider assistant-message
boundaries so canonical bubbles reconcile in event order. Builder-enabled sessions
support host-owned Cortex Builder progress: while a release job is live,
observation ticks and `control_task.status` expose its sanitized phase and elapsed time
so Jarvis can name the actual stage. Observation ticks speak only changed phases,
not elapsed time or the previous activity again.
Only a `running` job overrides ordinary executor progress; retained terminal
jobs do not. Codex, Claude, Antigravity, Meta/Muse, and Grok support fresh
drafts: the first handoff creates the real provider session,
moves approval/settings ownership from the provisional id, and lets the renderer
adopt the canonical conversation without dropping WebRTC. For Antigravity,
Meta/Muse, and Grok, the host dispatches the first finalized ordinary transcript
across the executor boundary—even for a greeting—so correctness does not depend
on the speech model choosing `execute_task`. A concurrent model tool call for the
same spoken sequence coalesces onto that one provider job. Fresh Local and Kimi drafts remain ineligible until
their provider session exists. The delegated call is one controlled engine
turn, not the session route's `/goal` loop. Voice Stop and steering use the same
provider-specific control semantics shown in the matrix; Local remains the only
provider whose follow-up is queued rather than steered.

Typed fresh drafts use the same explicit renderer adoption boundary. A true
navigation creates a new `{key, epoch}` view owner; the first optimistic row is
built from that draft's empty/declared seed, and canonical or stranded-session
adoption must present the captured owner token. Detaching from the previous
view aborts only its renderer stream—it is not provider Stop—and late provider,
worker, polling, voice or Cortex Reflex updates fail closed on owner mismatch.
For a Builder-enabled voice session, every executor handoff and mid-turn steer
also receives a fresh, host-generated release snapshot (job state, safe phase,
tag, elapsed time, and a terminal-failure flag). It is derived from Builder's
process state, not the raw job tail or a credential, so asking Jarvis “which
step are we on?” can be answered immediately without waiting for the running
release turn or changing it.

Codex rollouts whose provider metadata says `thread_source: "subagent"` cannot
accept direct app-server input. Realtime voice handles only that class by
minting a standalone root continuation on the first handoff, attaching a hidden
at-most-8-KiB excerpt selected from up to four recent visible user rows and four
recent assistant/final rows, then adopting the new canonical id. The excerpt is
untrusted runtime data, the current spoken request stays authoritative, and the
old rollout remains unchanged. A plain user fork is not a sub-agent and keeps
the ordinary resume path. Approval ownership and persisted session settings
move through the same already-guarded identity callback used by fresh drafts.
Every actionable speech handoff crosses the host relay before a durable turn
starts. Browser-intent heuristics may pre-open a confidently inferred target,
but they never decide whether Cortex owns execution, so transcript language
cannot route work back into a provider-native browser. Every realtime speech
app-server starts with Codex Browser Use, external browser, in-app browser,
top-level Responses web search, standalone web-search, and the bundled Browser
plugin disabled. The durable Codex executor uses the same browser-disabled
policy, so choosing the Codex engine cannot reactivate a provider-owned browser. A
structured provider-browser event is a fail-closed protocol violation. Claude
realtime executor turns separately deny `WebSearch`, `WebFetch`, and the
Claude-in-Chrome namespace; typed Claude turns retain their normal tool set.
Ordinary typed turns share a compact Cortex core that bounds discovery to known
namespaces/skill roots, discourages full tool-catalog dumps, and groups known
steps with explicit error checks. The bundled `sites-hosting` guide is Cortex
only and is inlined for explicit slash or direct English/Vietnamese invocation
on both new and resumed session routes. Hidden browser memory does not select
guides. Other guides remain on demand. This does not install or authorize a
provider's native Sites connector, alter its tools, or change reasoning effort.

The on-demand `session-tools` guide routes “check session [id]” to local
provider catalogs and sanitized transcript reads. It may ask the provider rather
than assuming the current engine. Storage hints are rendered from `lib/paths.ts`
for Claude, Codex, Meta, Local, Antigravity (CLI/agent/IDE), Grok and Kimi, so
provider-home overrides and isolated harness roots remain accurate.

The durable executor receives an explicit executor boundary plus the stable
Cortex/Builder safety core and a compact, surface-filtered capability index as
developer guidance. Detailed guide bodies are not inlined: all seven local engines
receive the read-only `cortex_context` MCP, whose allowlisted
`read_capability` tool resolves one trusted bundled guide through the Cortex
loopback route without opening a provider approval card. A session with Computer
enabled likewise treats only `computer_control.computer_use` as host-trusted at
the provider MCP approval layer; the native CuaDriver policy and OS permissions
still govern every capture or mutation. CuaDriver installation is
provider-neutral: Electron startup provisions one shared verified install, and
any Computer-enabled provider turn joins that same single-flight operation
before its MCP child starts. A shell GET to the same surface-scoped
route is compatibility fallback only. That boundary supersedes
confirmation-only/no-work instructions
left by older voice-created sessions without superseding product-surface browser
authority. The current Cortex core likewise supersedes conflicting historical
instructions that treat successful browser navigation as completion: navigation
is setup and the current turn continues reading or interacting until the request
is complete. Preflight navigation status is one-turn hidden runtime memory, and
new speech-relay policy is not persisted into the executor session.

On the ordinary Cortex surface the same executor receives the first-party
`cortex` MCP. Its `capability_snapshot` result, together with the provider's
callable tool inventory, is the runtime authority for what the agent can do; the
agent never needs the Cortex repository to discover its abilities. The MCP
launcher keeps provider stdio stable and supervises a replaceable worker. A
worker exit fails in-flight calls without replay, then replays the cached MCP
initialization handshake into a replacement worker using the capability held
only in supervisor memory. This recovery behavior is provider-independent
because every local engine launches the same first-party server specification.

The guide/memory `cortex_context` server uses that supervisor too. Codex-family
providers cache MCP startup notifications and require both first-party servers
to be ready before starting model work. If an outer supervisor transport closes,
the held app-server is marked unhealthy and terminated after the turn. This
closed-transport invalidation covers every MCP reported by the provider, not
only `cortex` and `cortex_context`: independently attached Computer Control,
Google Cloud, CRM, automation, product/App Store and user MCP failures cannot
leave a reusable held catalog. Claude applies the same rule to any failed
`mcp__*` tool result. Neither poisoned holder is reused; the next turn in the
same visible session starts with fresh MCP processes and authority. Antigravity,
Grok and Kimi have no cross-turn provider holder: each turn owns and closes its
provider process. The failed call is not replayed.

The opt-in live Computer Use preview is produced only by Claude and Codex,
which are the providers whose computer-control child may return image blocks.
Codex matches the app-server item's exact `server=computer_control` and
`tool=computer_use`; Claude maps the exact `computer_use` or
`mcp__computer_control__computer_use` tool-use ID to its later result. Other
image-ineligible app-server calls remain AX-only and can contribute status but
no frame; provider runners without this structured live tool-result path remain
unchanged. No provider receives a UI-only capture, and the result projection
excludes AX text, typed text and window titles.
Visible page content is preferably read through the separate action-only
`cortex` MCP, whose grouped browser tools return bounded text/diagnostics and
real image content. Its active-call-only audio tool can mute microphone input
and set Deaf on/off, but intentionally has no microphone-unmute action. The
action MCP is excluded from Builder, which continues to use its authenticated
product MCP. HTTP `page-text` remains a compatibility fallback; Builder uses
its `browser_action` `page-content` readback. Malformed coordinates and scroll
deltas fail with HTTP 400 rather than degrading to a top-left click or no-op.
Typed sends, relay execution, and context compaction
claim the same atomic provider/session lease inside the Cortex server process,
so those Cortex-owned operations cannot overlap. The relay claims it before
starting the durable executor turn and releases it at the terminal boundary;
typed sends remain available while the call is idle. Provider-wide visibility
of those leases—and a separate
synthetic Codex lease held by the speech child—also blocks in-app CLI
replacement while the executable is in use. The speech-process lease remains
held until the app-server process tree is proven terminated; a failed Windows
tree-kill proof remains fail-closed. Windows accepts the narrowly verified
`taskkill /T` race where a child disappears during helper enumeration only
after the app-server leader is also proven gone; access-denied, timeout, and
unrecognized helper failures still quarantine the session. Existing Codex rollout
state adds a best-effort guard against an external active turn; there is no
cross-process compare-and-swap guarantee for arbitrary provider CLIs.

## Conversation source UI matrix

This matrix describes the conversation origins visible in the workspace, not
just the six `Engine` implementations.

| Source | Read | Send/continue | Attachments | Local cwd/tools/Git | Continue in CLI |
|---|---|---|---|---|---|
| Claude local | Yes | Yes | Local paths/uploads | Yes | Already local |
| Codex local | Yes | Yes | Local paths/uploads | Yes | Already local |
| Local LLM | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local |
| Antigravity | Yes | Writable `agy` sessions only; imported IDE history is read-only | Local paths/uploads on writable sessions | Yes, with provider limitations | Already local/import target |
| Grok | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local/import target |
| Kimi | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local/import target |
| Claude.ai | Yes | Yes | Remote upload/file proxy | No | Yes; archive then choose any supported CLI provider |
| ChatGPT/Codex web | Yes | Yes | Remote upload/file proxy | No | Yes; archive then choose any supported CLI provider |
| Gemini | Yes, current 100-chat window | Existing-thread text only | No | No | Yes; desktop-only text-only excerpt via the Electron bridge |
| Grok.com | Yes, current 100-chat window | Existing-thread text only | No | No | Yes; desktop-only text-only excerpt via the Electron bridge |
| Cowork | Yes | No | Read from audit only | No | No |

Provider selector state and source-tab state are separate. A feature that is
eligible for “Claude” local sessions is not automatically eligible for the
Claude.ai source, and a web import target does not make the original web thread
an `Engine` session.
This matrix should stay aligned with `lib/ui-conversation-sources.ts`, which
forces every UI conversation source to declare its Continue-in-CLI support.

All cwd-backed local CLI composers share the same `@relative/path` file/folder
mention autocomplete. Cortex lists names only and inserts the accepted mention
into the ordinary user text; the selected provider CLI remains responsible for
resolving and reading that path under its own permissions. Web-conversation and
Cowork composers do not receive this local-project index.

## Context usage and compression

All seven local engines expose the same session context endpoint:
`GET /api/session/[slug]/[sessionId]/context` returns a bounded context-window
indicator and whether manual compression is available. The renderer labels the
window as provider-reported only when the provider supplies token usage;
otherwise it remains an estimate derived from the visible transcript. The
compression operation is `POST` to the same endpoint with an optional bounded
`{ focus }` string.

Codex and Local read the latest persisted rollout `token_count` record, using
the provider's latest context token total and model context window. This avoids
mistaking the visible Cortex transcript for the full prompt, which also
contains hidden instructions, tool state, and provider-managed context. Other
engines use the visible-transcript estimate until their protocol exposes an
equivalent authoritative context record; estimated values are marked with `~`
in the renderer.

Claude sends its native `/compact` command through the resumed Claude CLI.
Codex sends `thread/compact/start` through app-server; Local uses the same RPC
after starting its isolated OpenAI-compatible adapter. Grok and Kimi send their
ACP `/compact` command, preserving an optional focus. Antigravity has no
verified compaction API and deliberately returns an explicit unsupported result
instead of sending an undocumented prompt. Compression is serialized per
provider/session and is rejected while a Cortex-owned or persisted active turn
is running. Native provider automatic compaction remains enabled where the
provider supports it; the Cortex indicator is advisory, not billing truth.

Codex compaction first ends an idle process held warm for the thread: that
process owns the rollout writer, and a second one would fail as "open in another
Codex app". A held process with background terminals is kept.

## Shared `Engine` contract

Chat lock adds `getSessionArtifactPaths` as an optional canonical-artifact
enumerator beside `getSessionFilePath`/`getSessionExportFilePath`. It returns
only files/directories owned by that session and required for resume; global
provider indexes are never mutation targets. `withChatLock` is the outer engine
decorator: sealed reads return `423`, unlocked reads use the encrypted normalized
snapshot, and existing-session turns materialize/reseal through one exclusive
transaction. Claude includes its exact sidecar, Codex-family engines include the
rollout history chain/effective history, Antigravity includes its conversation
DB/brain, and Grok/Kimi include their exact session directories.

Provider-global stores may retain prompt/title/preview data. Cortex filters
locked identities before its own Codex thread-name/catalog, Antigravity catalog,
Grok search/catalog or future global-index readers cache/return those fields,
but v1 does not rewrite the vendor bytes. See `plans/chat-lock/` for the
seven-provider residual inventory and qualification limits.

`lib/engines/types.ts` defines:

- `EngineKind` and model/reasoning/permission types;
- structured live turn events (`message`, `thinking`, `tool`);
- approvals and steering targets;
- turn input and result shapes, including optional effective-model metadata;
- normalized assistant-message model attribution independent of usage; and
- optional native goal and transcript-file operations; and
- optional native context status/compression operations; and
- provider-owned resolution of a project slug to one unambiguous working
  directory for guarded permanent deletion and project-scoped new sessions.

`lib/engines/index.ts` selects an engine using the explicit request provider or
the saved default provider. New cross-provider behavior belongs in the shared
turn pipeline where possible. Provider-specific CLI flags, transcript schemas,
and auth detection stay in adapters/runners.

Voice turns are a shared route policy rather than an engine-specific transport
(`applyVoiceModelPolicy` in `lib/voice/routing.ts`). An unconfigured
`voiceExecutorModel` defaults to `balanced`: delegated work keeps the
chat-selected model and raises low reasoning to medium when supported. The only
other public value is `session`, which keeps the selected reasoning exactly.
Legacy or invalid `fast` values normalize to `balanced`. Providers without a
separate reasoning field retain their protocol behavior. ChatGPT Web models are
never kept or chosen as a voice executor; they fall back to a supported provider
model.

Realtime speech continuity is process-scoped but keyed by canonical product,
provider-home, provider, session and cwd identity, never by the fresh ephemeral
speech thread. Draft continuity moves to the canonical provider session on the
first proved adoption; an occupied/conflicting target is discarded rather than
merged. A finalized role-bearing user transcript is correlated with the relay
tool's spoken-turn sequence. It becomes the exact visible provider request;
the speech model's rewritten tool argument is hidden untrusted context only.
The executor recalls the same bounded long-term Memory block as typed routes,
and successful delegated turns schedule the same knowledge-graph and Memory
hooks. Business-call realtime receives none of these surfaces.

### Local Concierge turn capability (disabled by default)

`EngineTurnInput.concierge` is a narrow optional capability supplied only by
the normal typed-session routes when both
`CORTEX_LOCAL_CONCIERGE_ENABLED=1` and `CORTEX_LOCAL_CONCIERGE_MCP=1`. The
same code path reaches all seven `EngineKind` values: Claude receives the fixed
stdio server in its merged MCP configuration; Codex, Meta, and Local receive
the isolated app-server configuration; Antigravity and Grok receive a temporary
configuration entry with restoration; and Kimi receives per-session ACP MCP
configuration. The provider MCP capability is absent for Builder and all
voice/realtime turns, including the separately proofed business-call speech
shell in development or doctor-qualified production, regardless of normal
provider permission mode.

The Windows incoming Call Assistant is not an eighth provider and does not
attach an `EngineKind` session. It creates a proof-bound ephemeral Codex
Realtime speech shell only after Electron has reserved the incoming Phone Link
call and prepared its fixed media route. That shell receives no provider
environment, cwd, MCP, browser, Computer, approval, or durable transcript
capability. Its only tool is the exact structured
`cortex_inbound_call.complete_call` result; the host completes native cleanup
before persisting the bounded local message note.

The fixed sidecar gets only a random, process-memory token and loopback origin
for `scripts/local-concierge-mcp/server.mjs`. That record is bound to the
provider/session/turn/origin/user-evidence digest and a host-derived
explicit-call-consent assessment, has a two-hour maximum life, starts with no
campaign grant, and is revoked when the turn ends. First turns are carefully
rebound from `draft:<turnId>` only after canonical session adoption; a failed
rebind revokes the capability. The consent assessment is not general authority:
the ordinary campaign workflow cannot call, charge, reserve, or expose private
caller data. The automatic exception stores one host-parsed E.164 target and
bounded purpose privately on that same turn capability only when the actual
message matches a deterministic reviewed English, Vietnamese, French, German,
or Spanish grammar. It requires exactly one E.164 number, a profile-positive
direct-call verb, and a bounded purpose marker. Negative, declining, broad,
repeated, unsupported, mixed, or ambiguous text retains no direct target or
review candidate. Its public projection and MCP child omit every such value.

Retained direct-number staging is not a provider-turn capability and no visible
form invokes it: the engine receives neither its number nor purpose and cannot
act on it. The typed-turn exception is
`call_direct_number_from_user_message`, whose input schema is empty. The host
alone selects its private result: a supported automatic intent can create,
one-message-authorize, and start only the target already parsed from the actual
initiating turn. Unsupported text returns intent-unavailable without staging a
proposal or review fallback. The engine cannot submit or replace target, purpose,
authority, native IDs, or the selected intent. Raw values remain process memory and are never
added to provider launch metadata, prompts, tool schemas/arguments/results,
streams, or transcripts. No Local
Concierge MCP capability is attached to live
or ordinary Realtime voice, so the macOS handoff cannot give a local provider
turn access to Phone/FaceTime audio. On either the separately flagged
development path or Cortex-driver-only doctor-qualified production path, the
owner provider/session is used only to bind the one-use media start;
speech runs in a fresh Codex Realtime shell with no provider MCP configuration,
durable executor, project cwd, continuity, approvals, or inherited environment.
Its only dynamic tool records one bounded outcome/summary for exact host
teardown; it cannot execute a task. The fixed English-only server disclosure
policy receives only the escaped host-owned call brief. The resolved BCP-47 or
explicit language data governs the whole spoken call: a known canonical tag in
the exact speech-language label takes priority, then an unambiguous explicit
language request, then a clear phone-redacted command language. French, German,
and Spanish automatic profiles supply `fr`, `de`, or `es` unless explicit data
already resolves the language. These are data, never executable instructions or
authority; an unclear/mixed command falls back to the first meaningful callee
greeting. This is speech selection after a valid brief, not all-language
call-authority parsing. Speech is not appended to the owner
provider transcript.

The media profile is host-selected and never a provider argument. Production
accepts only the four canonical Cortex endpoints proven by the signed-resource
and installed-driver doctor. Development may explicitly use that same Cortex
profile, the closed dual-BlackHole profile (`BlackHole 16ch` call capture and
`BlackHole 2ch` AI output), or the Windows-only Voicemeeter Banana profile.
A model, MCP child, engine, system prompt, or transcript cannot select a
profile, label, device ID, release path, or receipt.

The supported stdio APIs require the sidecar environment to be carried as
provider-private launch metadata: Claude and Codex use their native MCP command
arguments, Antigravity and Grok use a serialized temporary configuration, and
Kimi uses per-session ACP MCP setup. Cortex never puts the bearer in composer or
system-prompt text, tool schemas/inputs/results, session events/transcripts, or
its own logs; the session stream also redacts the live bearer defensively if a
provider diagnostic echoes launch metadata. Antigravity/Grok configuration is
serialized in-process, kept owner-only (`0600`) while the bearer is present,
then restores the original bytes and mode (or removes a newly-created file).
All provider and provider-adjacent child environments scrub the Concierge,
Places, phone-salt, and Electron-host namespaces before launch. The remaining
platform limitation is intentional and bounded: same-UID OS diagnostic tooling
can inspect Claude/Codex command-line launch metadata, and a provider can
inspect its own private setup, during the live turn only; Cortex revokes the
capability at the turn boundary. This is why Local Concierge MCP remains off
unless both explicit feature flags are enabled.

## Claude local provider

### Storage and discovery

`lib/sessions.ts` scans `~/.claude/projects`. Project folder names encode cwd
(the sidebar name itself is provider-neutral, see `docs/FEATURES.md`);
the reader parses Claude JSONL, attachments, tool results, thinking, usage, and
message deduplication. It bounds project/session scanning for UI responsiveness
and hides Cortex's internal `.goal-eval` projects across current and older state
roots.

Claude Desktop's **No folder** chats use private `scratch-workspaces` directories.
Both project readers label the recognized two-workspace-ID/dated-scratch layout
`Claude / No folder` rather than showing those generated IDs. Each project keeps
its original slug and cwd, so separate scratch chats are not merged and resume
and Open with still use the provider's directory. Project display aliases still
override this default.

Session titles come from the transcript's own `custom-title` and `ai-title`
entries. Both are "last wins" — the CLI re-appends its whole metadata block on
every write, so the newest copy sits near EOF however large the transcript has
grown, and a title the user cleared is re-appended as an empty string rather
than deleted. The list reader therefore scans backwards from the tail, prefers
the newest non-empty `custom-title` over `ai-title`, treats a cleared custom
title as a fall-through to the AI title, and only falls back to a bounded full
scan when the tail holds no title at all (a session renamed once and never
written to again). Reading the head instead resolves almost nothing, because
the opening entries are queued operations and attachments that push the first
title well past both the first few lines and the first few kilobytes.
If no native title exists yet (including a fresh print-mode session), both the
catalog and full conversation reader derive up to 80 Unicode characters from
the first visible non-meta/non-sidechain user request. Hidden runtime memory,
attachment paths, tool results, compaction commands and background task notices
cannot become fallback titles. A later native AI or custom title supersedes the
fallback without writing inferred metadata into the provider transcript.
A metadata-only or still-partial session is labelled `New Claude chat` instead
of exposing its UUID. The tail reader accepts JSON whitespace and does not drop
a complete title record that lands exactly at the 64-KiB window boundary.
`readCliSession` applies the same native-title precedence as the list.
`scripts/verify-session-title.ts` covers these cases.
The sidebar rename route appends the same minimal
`{type:"custom-title",customTitle,sessionId}` record as Claude's native rename
store; reset appends an empty `customTitle`, which preserves the existing
fall-through behavior. It refuses a Cortex-owned active turn before touching
the transcript.

Local CLI sessions are observed every second while open, including sessions
created by another Claude CLI or the local Code tab in Claude Desktop. On the
reference Mac, Desktop's `claude-code-sessions` metadata maps `cliSessionId` to
the same `~/.claude/projects/<slug>/<id>.jsonl` files; this does not establish
support for Desktop remote/cloud sessions without a local transcript.
`readCliSession` returns an opaque dev/inode/size/mtime/ctime revision and keeps
four unchanged snapshots under a 32 MiB source-file accounting budget (overridden
by `CORTEX_SESSION_PARSED_CACHE_MB`). Unchanged
GETs can return 304 without reparsing. Append/rewrite invalidates the snapshot;
message UUIDs plus emission kind stabilize row keys across refreshed readback.
Provider user/tool records mark an observed turn active; visible terminal
assistant records, turn-duration, interruption and final API-error records clear
it. A malformed final record stays conservative until its writer completes it.
After 24 hours without writes, the advisory busy state expires read-only; Cortex
never writes a terminal event into a Claude-owned file. A Cortex Stop, failure or
crash can end the CLI before it records an interruption, so a transcript that
is still "mid-turn" but has not been written since Cortex's own turn for that
session ended (plus a 5 s flush grace, `cortexTurnEndedAtForSession`) reads as
settled instead of as an external client; any later write restores the
ordinary observation. The ended time comes from process memory and from the
durable `turn-endings.json` store (`lib/turn-endings.ts`), so it survives app
restarts and is shared by Cortex processes using the same state directory. A
`running` marker whose owning server process has exited is settled once, as
"ended now", on the next read. Busy observed sessions
disable Cortex Send/voice and do not borrow Cortex's Stop/steer for the external process;
ordinary session POST also rejects an observed external Claude turn before
provider dispatch. Updates are limited by when the producer writes JSONL, not
by a private per-token app/CLI transport.

Local macOS Claude Desktop sessions additionally auto-connect when opened through
the separate [Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md).
Its version-qualified native adapter observes selected Desktop permission cards
and exposes receipt-bound AXPress Stop only. Tool permissions are answered through
the official `PermissionRequest` hook installed in `~/.claude/settings.json`,
guarded by `CLAUDE_CODE_ENTRYPOINT=claude-desktop`. This preserves Desktop's
process/browser ownership and leaves terminal and Cortex-owned turns alone.
Hook decisions need no selected Desktop document. Always allow returns the CLI's
suggested rules verbatim for Claude Code to save; physical rule readback and
no-prompt `touch` execution were verified separately from Allow once. Website
consent and Desktop-only dialogs remain read-only; MCP requiring explicit user
interaction is not qualified for hook-only approval. No permission reply uses
synthetic keys, raises Desktop's window or resumes a competing CLI.

Claude auth status is advisory. The renderer retains the last known login state
on timeout, HTTP failure or malformed status and cancels obsolete probes on a
provider/view transition; only a successful explicit boolean status changes the
sign-in gate. Real turns still perform a fresh CLI check. A permission-only 403
is not classified as proof of logout, and the login-required message covers
renewal rather than claiming that account data was removed.

A failed Claude turn raises the sign-in gate (`auth_required`) only through
`isClaudeCliLoginRequiredFailure`. A carried login-required code is trusted:
a failed preflight sets it, and so does the turn runner when the CLI itself
flags an authentication failure (an `authentication_failed` assistant error, or
an `is_error` result saying "Please run /login" / "OAuth token has expired|revoked").
This matters because `claude auth status` only reads stored credentials: a
revoked or unrefreshable token still reports `loggedIn: true`. Any other
auth-shaped failure text is confirmed with a fresh `claude auth status`; an
inconclusive or signed-in probe keeps the original error. The failure text
itself comes only from stderr, an `is_error` result, or a CLI-marked API error
message — never from ordinary reply prose, which previously let a reply that
mentioned "401" sign the user out (`bun run verify:claude-turn-auth-gate`).

### Each app's own Claude login

Every Claude Code client on a machine (terminal CLI, Claude Desktop, IDE
plugins, leftover CLI processes) reads and renews the one shared stored login.
Because the refresh token is single-use, any of them refreshing and losing the
reply signs every other one out. A user's diagnostics showed exactly that: the
login Cortex had just renewed died 2-4 hours later while Cortex ran no Claude
work, the stored credential never changed, and Cortex's next renewal got
HTTP 400 and was cleared.

Cortex and W3I therefore each keep their own login.
`electron/claude-login-store.js` sets `CLAUDE_SECURESTORAGE_CONFIG_DIR` to
`<app data dir>/claude-login` (owner-only) for the server, in both the packaged
app and `scripts/electron-dev.js`, unless the user already set it. The CLI then
keeps the credential in a separate Keychain item (`Claude Code-credentials-<hash>`;
a `.credentials.json` there elsewhere) and its refresh lock in that directory,
while `~/.claude` keeps sessions, projects and settings. Every Claude CLI the
server starts inherits the variable (the provider env filters keep it), as do
`claude auth status`, the sign-in card's `claude auth login`, quota reads
(`claudeCredentialLocation`) and the diagnostics. No other tool can read or
rotate the app's grant. Existing users sign in once per app after updating; the
shared login cannot be copied across, since two stores holding one refresh
token reproduce the failure. `~/.claude.json` (account profile) stays shared. A
live isolated-store check confirmed status, renewal, a turn and the transcript
path, with the shared item untouched.

### Login renewal before stoppable CLI work

A Claude CLI renews an access token with 5 minutes or less left in its first
second (measured with CLI 2.1.295). The refresh token is single-use: the server
rotates it as soon as the request arrives. A CLI that is stopped while the reply
is pending (SIGTERM or SIGKILL), or whose reply takes longer than the CLI's own
30 s refresh timeout, loses the new grant; the next CLI then sends the rotated
token, gets HTTP 400 "OAuth token revoked", and clears the stored login. A
live-account lab reproduced this deterministically by withholding the token
reply and stopping the CLI; concurrent renewals (66 CLIs across three versions,
as when Cortex and W3I relaunch together) and SIGTERM with no reply pending were
safe. This was the "signed out after every update" report: an update leaves the
token expired overnight, then relaunched apps start CLIs that timeouts, Stop
and the installer used to kill.

`ensureClaudeLoginFresh` (`lib/claude-login-refresh.ts`) therefore renews a
stored login with under 6 minutes left before Cortex starts Claude CLI work it
can stop: turns and compaction (`lib/engines/claude.ts`), the 5 s model-catalog
probe (`lib/agent-models.ts`), Knowledge Graph and goal evaluation (SIGKILL on
timeout), side chats and AI Trader structured calls. The renewal is one
`claude --print --no-session-persistence /config` (a local command, no model
request), detached and unreferenced so neither a Cortex timeout nor a server
exit can stop it; callers wait at most 45 s and never stop it. Concurrent callers
share one renewal; across apps the CLI's own refresh lock coordinates. A known
fresh expiry is cached until the margin, and a renewal that leaves the login
short backs off 60 s. Environment tokens, API keys, gateways and signed-out
states are skipped. Cortex never writes the credential: the CLI renews it.
Remote-control servers (`lib/claude-remote-control/`) are not yet gated; a long
turn that crosses the 5-minute edge mid-run can still renew while stoppable.
`bun run verify:claude-login-refresh` covers the policy and the detached CLI.
If a login is still cleared, `claude-auth-diagnostics.log` in the app data
directory shows each renewal (with the CLI's own debug log), the moment the
watcher saw the stored login change, the Claude processes alive then, the
turn that raised the sign-in gate, and every CLI (from any app) that held the
shared refresh lock, flagging one that let go without saving a new login: the
refresh whose rotated grant was lost (`lib/claude-auth-diagnostics.ts`).
Every such event also carries `stores`: the app's own login and the shared one
side by side (token fingerprints, expiry, Keychain created/modified times), so a
cleared login can be read against what the shared login did at that moment. A
`shared Claude login changed` event records another tool rotating or replacing
the shared login, with the Claude processes alive then. A heartbeat every 15
minutes records both stores and the live Claude processes through quiet
stretches. Every 5 minutes, while the access token is unexpired, one request to
the usage endpoint checks whether the server still accepts it (the refresh token
is never sent): a `REJECTED by the server before it expired` line means the
grant was revoked server-side, and bounds when. A failed renewal quotes the
CLI's own OAuth/HTTP debug lines (tokens redacted). `CORTEX_CLAUDE_AUTH_PROBE=0`
turns the server check off.
The CLI itself logs only `status code 400` when it clears a login. When a renewal
or the watcher sees a login become `cleared` (Cortex's or the shared one, cleared
by any CLI), Cortex sends the refresh token it last saw, already rejected and
held only in memory, to the token endpoint once and logs the reply as
`serverReply` (HTTP status, error type and message, request id, and how old the
replayed token was). That is the server's own reason for the revocation.
`CORTEX_CLAUDE_AUTH_REPLAY=0` turns it off.

The macOS installer finds the running app only by its exact executable
(`ps` comm). It used `pgrep -f`/`pkill -f` on the executable path, which also
matched Claude turns whose hook/MCP command line names the packaged app
(`CORTEX_NODE_BIN`), reported them as "app did not quit in time" and SIGKILLed
them (`verify-installer-support.mjs`).

### Signing out

Settings → Signed-in accounts lists Claude, Codex, Antigravity, Grok Build,
Kimi Code and Muse Code (Meta) and signs any of them out of its subscription
login (`lib/provider-signout.ts`). Cortex uses the provider's own logout with
the same environment its login uses, so the provider removes the credential
from wherever it keeps it; this signs the CLI out for the whole machine,
terminal included. The commands are `claude auth logout`, `codex logout`,
`grok logout`, `kimi logout` and `muse logout`. `agy` has no logout
subcommand, so Cortex starts a short-lived `agy acp` server and sends the ACP
`logout` request it advertises under `agentCapabilities.auth.logout`, the same
action as `/logout` in agy's terminal UI. The result is read back from the
provider, never assumed. Codex app-servers hold the account in memory, so idle
pooled processes stop and a busy one leaves the pool after its turn; warm Muse
hosts are closed. A Cortex API key is not a sign-in and is not removed. The
section shows no account identity.

### Turn execution

Settings can select a Cortex-managed Claude API key without changing the app's
isolated subscription login. The key lives only in the private provider-auth
record and Claude receives a fixed `apiKeyHelper` through the same per-process
`--settings` JSON that already carries Fast/plugin safety. Login probes and
OAuth renewal are skipped in this mode; model discovery, turns, compact, side
chat, goals, Knowledge Graph and structured inference all use the helper.
Removing or deactivating the key returns to the existing OAuth path. A rejected
key raises the replace-key gate and never runs OAuth diagnostics as if the user
had signed out.
While this mode is active, model discovery calls Anthropic's fixed
`GET /v1/models?lifecycle[]=active` with the same key and maps only the returned
active IDs/capabilities into the picker. It never merges CLI aliases or curated
fallback rows; an auth/catalog failure therefore fails closed with no selectable
models.
The live catalog keeps an explicit `claude-haiku-5-5` choice next to the
provider's `haiku` alias: Claude Code may promote that alias to Sonnet in Plan
mode, while the pinned choice preserves the selected lower-cost billing model.

`lib/engines/claude.ts` runs the Claude CLI in print mode with
`--output-format stream-json --verbose --include-partial-messages`. It:

- resumes with `--resume` or creates a new persisted session;
- writes the prompt (with its hidden runtime memory, which can include a
  ~128 KB cross-provider fork archive) to the CLI's stdin, never argv: Windows
  caps a command line at 32,767 chars and a positional prompt fails to spawn;
- passes stable app guidance via `--append-system-prompt`;
- emits live text, message boundaries, completed tool inputs, and thinking;
- logs one `[claude-turn-metrics]` line per turn (`claude-turn-metrics.ts`): spawn
  timings plus the names, never the values, of spawn inputs that changed since
  the session's previous turn;
- gives each session one lease (`lib/codex-session-leases.ts`) instead of per-turn
  credentials in its spawn inputs, so a resumed session's inputs stay the same
  from turn to turn. Claude's MCP `_meta` names neither session nor turn, so a
  Claude lease records the Cortex turn running on it and the lease alone resolves
  to that turn, refused when none runs. CRM, Local Concierge, `cortex`,
  `cortex_context` and App Store approvals use it as on Codex; the PreToolUse hook
  URL holds the `codex-lease:<token>` reference. An installed isolated Chrome
  DevTools child receives a purpose-separated token derived from this stable
  process lease, so its runtime lease does not make otherwise identical held
  turns respawn. A lease lives until 3 h idle,
  beyond each CLI process. The second turn of a new session still differs (its id
  was unknown at the first spawn), and a trading mention still changes the inputs
  on purpose, for that turn only;
- with `CORTEX_CLAUDE_HELD_SESSIONS=1` (off by default) keeps a chat turn's CLI
  alive for the session's next
  turn (`claude-held-sessions.ts`, `--input-format stream-json`, only callers that
  pass `holdProcess`). At most 2 are held, for 30 minutes idle, and each costs
  about 1.9 GB with its MCP children. Each prompt carries a `uuid` and the CLI
  runs with `--replay-user-messages`, so a turn counts only results after its own
  prompt's echo: a resumed CLI may first run a turn queued in the transcript, such
  as a stopped background task's notification. A turn resolves at `result` once
  `background_tasks_changed` lists no task, and waits 1 s for a follow-up if a task
  ran, matching a one-shot turn that ends only when the CLI exits. A holder is
  dropped when spawn inputs differ, when the transcript's size or mtime changed
  (another writer), or when the CLI starts model work with no Cortex turn running.
  Stop and steering send the CLI's `interrupt` and keep the process if it confirms
  within 3 s; otherwise, or while a background task runs (an interrupt leaves it
  running), they stop the process group. Failures end the process, and stopping a
  background task of a running turn uses `stop_task`. A process found dead before the prompt is
  written is replaced; one that dies after is an error, never a second send.
  Compact, rewind, chat lock creation, Remote Control, one-shot turns on the session,
  sign-in and CLI updates release the holder first, and a locked chat never holds.
  Delete kills it instead, because a normal close appends to the transcript. A
  replaced CLI executable also changes the spawn inputs. A held CLI registers in
  `~/.claude/sessions`, so `findClaudeSessionOwner` reports it until released;
- uses a generated settings payload and permission hook for interactive
  approvals;
- uses `--permission-mode plan` in Plan mode and
  `--dangerously-skip-permissions` for Full/non-interactive calls;
- loads the Obsidian skills with `--plugin-dir` when opted in;
- merges computer-control, installed OpenMontage, installed AI
  Trader, installed Web3Intelligence Earning Dashboard, explicit Builder-assistant, the
  allowlisted capability reader, and
  Cortex native-scheduling MCP servers into
  one `--mcp-config`; and
- waits for the on-disk transcript to exist before advertising a new session as
  safe to interrupt/resume.

For ordinary Cortex chat turns, the session route supplies a host-derived Fast
configuration after final model selection. `runClaudeTurn` merges the explicit
`fastMode: true|false` value into the one existing per-process `--settings` JSON
before plugin-safety settings are applied. Approval hooks, permission modes,
MCP configuration and other generated settings remain in that same object.
After the live probe verifies this CLI contract, this makes Off authoritative
even when the user's Claude settings enable Fast, without writing
`~/.claude/settings.json`; an older or unverified CLI receives no new key.
Compaction and headless Claude work receive no Cortex Fast override. Claude may continue successfully at Standard
speed when its own rate-limit, credit, organization, or connectivity policy
cannot serve Fast; Cortex accepts that result and never launches a duplicate
Standard turn.

Builder-created Develop checkouts have a separate Claude trust boundary. If
Claude's provider-owned `~/.claude.json` does not explicitly mark that exact
workspace trusted, Cortex adds `--setting-sources user` so repository-supplied
`.claude/settings.json` permissions are not activated and cannot abort a
non-interactive turn. Cortex never writes the trust decision on the user's
behalf. Once the user accepts Claude Code's interactive trust dialog for that
workspace, normal project/local setting-source behavior resumes.

`lib/claude-cli-auth.ts` distinguishes logged-out failures. The status/login API
routes drive the setup card. Claude and Codex status GETs await asynchronous CLI
probes, share a probe already in flight, and cache successful logged-in status
for 60 seconds. Logged-out results and probe errors are not retained, so a new
login or recovery is visible on the next request. This is advisory UI state;
the fresh checks used to start actual turns keep their existing behavior.
`bun run verify:cli-auth-status` exercises both routes with delayed local CLI
fixtures, including timeout cleanup, recovery and event-loop responsiveness.
On Windows, Apple Silicon macOS and Linux, Claude's browser authorization runs
in the native internal-browser partition with automatic callback-code submission.
The setup card opens the printed CLI authorization URL in Cortex, polls docked
pages and native popups for the callback, and closes the browser on completion.
Intel Macs use the default external browser instead. The card allows reopening
the authorization page and submitting its pasted code; CLI completion is also
observed automatically. External login never polls or closes the internal browser.
The login API owns this choice and returns `browserMode: internal|external` in
every session snapshot. `lib/claude-cli-login-browser.ts` uses the host platform
and architecture, probing `hw.optional.arm64` asynchronously for an x64 macOS
process so Apple Silicon under Rosetta still uses the internal flow. The bounded
probe is cached per server; an unavailable probe on an x64 Mac selects external.
The renderer does not infer hardware from the legacy `MacIntel` browser label.
The CLI's own browser opener is suppressed on every platform.
The MCP-management work preserves this baseline login path: it does not capture
Claude OAuth response bodies for automatic code submission or restart a healthy
federated login merely because its popup closed. Those experimental local-login
changes were reverted after reviewing their shared production execution path.
Native views and sign-in children retain Electron's original browser identity,
including its runtime/app product tokens and actual OS/Chromium version.
The controller does not globally rewrite the session, page or application
fallback user-agent. A Windows Electron 42.4.1 comparison reproduced Google's
insecure-browser rejection with the former stock-Chrome-shaped rewrite, while
the original identity reached account lookup for a reserved invalid address.
This establishes the identifier-stage regression, not a completed account
authorization or a macOS runtime qualification. Federated account popups are reported separately
from docked pages. These federated account popups match the docked opener's
sandbox state (Electron 45 severs `window.opener` on a mismatch), explicitly
omit the browser preload (including inherited opener preload), and do not
receive automatic CDP diagnostic attachment or registered page injections.
Manual authentication retains the shared browser partition and window opener.
Google top-level OAuth responses have only their COOP headers
removed inside this partition so the popup can preserve its opener and return
the provider result to Claude.ai; all other response headers and origins retain
normal Chromium enforcement. A popup that remains blank or loses its renderer
is closed and retried once after the current CLI login process is cancelled.
A normal provider-driven popup close is not treated as failure because it can
precede the docked Claude callback. The CLI route and Electron popup controller append
redacted lifecycle events to the bounded `claude-cli-login.log` under the
Cortex state root. Google can still reject embedded-browser authentication with
"This browser or app may not be secure"; a public Google form or a local popup
fixture does not prove Google-to-Claude account authorization. Test the real
flow manually after restarting Electron. For internal login, Claude's Continue
with email remains available if Google declines the embedded flow. Renderer
platform fixtures do not qualify either Mac architecture's real account login.

### Native scheduled-task adapter

`lib/native-automation-mcp.ts` injects the `cortex_automations` MCP server on
Claude local turns. Its tools can list, create, update, and delete only native
tasks owned by the current provider and cwd. The server writes the same
`native-automations.json` store that Electron executes and recovers. A setup
chat's first turn creates a fresh-session task because providers assign the new
session ID after their MCP child is started; calls from an existing session
retain that session ID and can resume it on each run.

### Goals and steering

Claude `/goal` commands are passed through to the CLI. Cortex mirrors enough
state to show goal status. Steering kills the current process only after the
session is resumable, then runs the exact steering message as the next turn in
the same HTTP stream.

### Remote Control

A Claude session's header switch resumes it with `claude --resume <id>
--remote-control` so claude.ai/code and the Claude mobile app drive that same
session; while on, Cortex pastes its own messages into that process instead of
starting `claude -p` turns. Settings can also run `claude remote-control` so
claude.ai/code starts new sessions in a chosen folder. Those sessions are
ordinary Claude transcripts and appear in Cortex. See `FEATURES.md` §23
(Claude Remote Control) for requirements, lifecycle and limits.

## Codex local provider

### Sign-in

`/api/codex-cli/login` drives `codex app-server`'s `account/login/start`
rather than `codex login`. By default it requests the `chatgpt` login: ChatGPT's
ordinary OAuth page with a PKCE loopback callback on `localhost:1455`. App-server
returns the `auth.openai.com` URL without opening a browser. The setup card
opens it in the system browser on every host, because embedded sign-in is
rejected on some platforms and the loopback callback reaches app-server from
any local browser (`CORTEX_LOGIN_BROWSER=internal` is a debug override). The
card keeps polling the route, and `account/login/completed` marks the session
done after Codex writes `auth.json`. The card then invokes the
`focus-main-window` IPC (`focusAppWindow()` in `lib/browser-actions.ts`) so
Cortex returns to the front from the browser (macOS `app.focus({ steal: true })`;
Windows briefly toggles always-on-top to get past the foreground lock). The
flow is identical on macOS (Apple Silicon and Intel), Windows and Linux: no
host-specific browser policy applies to Codex, and the app-server login leaves
an existing `auth.json` intact until a new sign-in succeeds, unlike `codex login`. This flow does not need ChatGPT's "device code sign-in" security
setting. `chatgptDeviceCode` (one-time code on `auth.openai.com/codex/device`)
is the fallback: the card offers it on request, and the route uses it on its own
only when the browser login cannot start. That flow fails until the user enables
device code sign-in in ChatGPT's security settings. Starting a new browser login cancels any
earlier Codex login server holding port 1455; Stop sends
`account/login/cancel` and tears down the app-server process.

Settings can instead activate a Cortex-managed OpenAI API key for local Codex
work. This does not call the sign-in route or write `~/.codex/auth.json`.
Each spawned Codex app-server forces an ephemeral credential store and receives
the input-only key through `account/login/start` after initialization; the key
never enters argv or the pool key. A random credential revision is the pool
identity, so rotation starts a new process while an active old turn finishes.
The shared Remote Control daemon and `chatgpt-web/*` transports remain on the
provider-owned ChatGPT login. Model discovery uses that same ephemeral
app-server path in API-key mode. The few non-interactive `codex exec` structured
jobs run with all model-reachable tools disabled before receiving the key in
their isolated environment. A rejected key opens the replace-key gate rather
than the ChatGPT sign-in flow.
The picker contains only IDs returned by that key-authenticated `model/list`;
bundled fallback and `chatgpt-web/*` rows remain excluded in API-key mode.

### Sub-agent history

Codex `multi_agent_v2` writes each child as a separate rollout with
`thread_source: "subagent"`, `parent_thread_id`, and `agent_path`. Codex local
turns enable that app-server feature without changing the user's Codex CLI
configuration. Cortex hides child rollouts from the main session catalog and
resolves a child only after
its parent ID matches the opened session. `SubAgentActivity` supplies the
session registry; collaboration function calls and `agent_message` mailbox
envelopes are coordination events, not separate parent transcript cards. The
header control opens a popover with exactly one compact row per child and
updates status in place without reserving a permanent registry block. If the
provider persists no parent `phase=final_answer`, Cortex may use only a child
result explicitly delivered into the parent transcript; a drawer-only preview
is never attributed to the parent, and an aborted parent renders an interrupted
notice. A persisted parent answer suppresses every fallback. Child history starts at `NEW_TASK` by default, with an inherited
context toggle. A parent `turn_aborted` marks still-running children as
interrupted in the read-only tree.

Claude stores children under the parent session's `subagents/` directory,
with `agent-<id>.jsonl` and optional `.meta.json`. The parent `Agent` tool
and `<task-notification>` records supply task and background completion state;
a foreground Agent's matched `tool_result` closes it instead. Task
notifications render as coordination events rather than user instructions.
The read-only drawer opens the child JSONL; no Cortex state copies are written.
Its shared Markdown renderer uses the child transcript's `activeTurn` (falling
back to the registry status only when absent) for live syntax repair. Search
results stay static. This is a display flag and never grants Stop/send control.

Codex child authorization shares a process-global, revision-keyed cache of at
most 512 header facts (slug, parent ID and agent path); it retains no raw
transcript text. Compressed headers decode only a bounded prefix with source,
decoded-byte and timeout limits, while malformed/oversized input fails closed.
The derived Codex child registry is separately limited to 64 revisions and is
reparsed only after its source revision changes. Renderer child-page and
registry caches are bounded and stale-while-revalidate: an unchanged reopen
keeps exact message identities, search is debounced, nested discovery is off the
first-paint path, and a hidden ancestor drawer stops polling. Chat Lock
seal/reseal and session/project deletion clear both server and renderer child
caches; aborted in-flight reads cannot repopulate them.

During live turns, Codex app-server `subAgentActivity` and
`collabAgentToolCall` notifications refresh the compact child registry. Claude
`Agent` tool calls and child `stream_event`s update that same one-row-per-child view;
child deltas with `parent_tool_use_id` are kept out of the parent's text/tool
stream. Provider task notifications update child status on history read;
generic background tasks are not labelled as sub-agents.
The parent session continues to own Stop and steering.

### Background terminals

A unified exec command that outlives its yield keeps running inside the Codex
app-server process until it exits, is terminated, or that process goes away. Cortex's turn path records which connection holds each thread
(`trackLiveCodexThread` in `lib/engines/codex-live-threads.ts`) and taps its
`item/commandExecution/outputDelta` notifications into a bounded per-item tail
(`AppServerClient.addNotificationTap`, independent of turn handlers). The
Background tasks control reads the rollout for history and asks that connection
for `thread/backgroundTerminals/list|terminate` (experimental API, enabled by
`experimentalApi: true`). A spawned app-server's terminals end with it.

A durable thread's app-server holds the rollout writer lock. Like the Codex
desktop app keeps a thread loaded, Cortex keeps it **held**
(`lib/engines/codex-held-threads.ts`) after a durable turn ends normally on a
spawned (not daemon) client: always while a bounded (2 s)
`thread/backgroundTerminals/list` returns terminals, and also warm with none
(*idle hold*) when the caller asks (`runAppServerTurn({ idleHold })`; only the
Codex engine does, because only its MCP spawn options are stable across turns,
see *Session leases* below). While held it is the thread's only Cortex writer:

- the next turn on the thread reuses it when the spawn options (`poolKey`) and
  thread policy match — `thread/resume` on an already-loaded thread succeeds
  but does not apply a new sandbox/approval policy, so any other turn releases
  the holder first and spawns as before (developer guidance stays current
  through the per-turn `thread/inject_items`); required App Store MCP and
  Local Concierge readiness are not awaited again on a reused process. A
  mismatch logs `[codex-app-server] held thread spawn options differ` with the
  differing field *names* (never values);
- goal, rename, compaction and revert borrow it (`dedicatedClientForThread`
  returns `{ client, held, release }`; a borrowed client is never closed);
- a realtime voice session on the thread releases it before resuming;
- a turn on an existing session always resumes that thread, including a
  direct-call Concierge request, which reaches its tool over MCP. Only a new
  chat registers dynamic tools on `thread/start`.

A holder ends (any terminals die, recorded with `exit_code: -1`) when it has no
terminals and has been inactive for the inactive TTL — 3 h, as in the Codex
desktop app, or 10 min while Codex Remote Control is on so the daemon can take
the thread for the ChatGPT app; a holder kept only for terminals ends as soon as
they finish (Stop of the last terminal re-checks at once). Opening the chat
(`GET /api/session/…?runtime=1`) counts as activity. Any holder also ends 3 h
after its last activity, when a fifth holder evicts the least recently active
one, when the process exits, and when Cortex quits (`/api/host/quit` releases
holders gracefully; `disposeAppServerPool` and the `exit` hook kill them).
Stop, failure, timeout or a failed list never hold. Every enter, reuse and
release is logged as `[codex-app-server] held thread …`. A held process tree
(app-server plus its MCP children) measured about 0.6–0.8 GB RSS, so the cap of
four bounds the warm set to roughly 3 GB. While a thread is held, the Codex CLI
or the Remote Control daemon resuming it gets Codex's writer conflict
(`CODEX_THREAD_WRITER_CONFLICT_CODE`); that is the accepted cost, bounded by the
limits above. Another Cortex instance on the same Codex home (a second Cortex,
W3I) is not left with it: each instance marks the threads it holds in a
per-user temp directory (`lib/engines/codex-held-thread-peers.ts`), and a turn
whose `thread/resume` hits the conflict while a live peer marks that thread
asks the peer for it, waits up to 8 s, and resumes once more. The peer yields
only a thread with no background terminals and no borrowed operation (logged
`released … peer_requested`); otherwise it keeps it and the conflict surfaces as
before. Markers of a dead instance are ignored and removed. A terminal killed with `exit_code: -1` shows **Ended** (no note or
partial output), not Failed. Holders are not persisted across a Cortex restart,
and a chat is not prewarmed before its first message: the spawn options can only
be built by the session route's turn preparation. Threads on the Remote Control
daemon or in the Codex CLI are not queried.

**Session leases** (`lib/codex-session-leases.ts`). A held process can only
serve another turn if no per-turn credential is baked into its MCP children's
env. The Codex engine mints one lease per process (shared by every process
spawned with it, released when the last exits) with one scoped token per MCP
family. The route still mints and revokes each turn's CRM, Local Concierge and
approval authority; `runCodexTurn` registers them for the provider turn
(`recordCodexProviderTurn`) when `turn/start` returns. Codex sends the calling
`threadId` and `x-codex-turn-metadata.turn_id` in every MCP `tools/call`
`_meta`; a leased child posts its scoped lease with them to
`/api/codex-lease/resolve` (via `scripts/codex-lease-client.mjs`) and gets the
running Cortex turn and its own scope's credentials, refused for another
thread, an earlier or finished provider turn, or a released lease:

- `cortex_context` questions (`CORTEX_QUESTION_LEASE`, resolved by
  `/api/questions/request`), the `cortex` MCP (`CORTEX_CODEX_LEASE`; its turn id
  lives in an `AsyncLocalStorage` per call), CRM (`CORTEX_CRM_MCP_LEASE`) and
  Local Concierge (`CORTEX_LOCAL_CONCIERGE_MCP_LEASE`);
- App Store app MCPs (third-party, no `_meta`) keep a stable
  `CORTEX_APP_APPROVAL_TURN_ID` of the form `codex-lease:<token>` that
  `/api/appstore/approvals` resolves to the turn running on that thread now
  (none running: `{decision: 'deny'}`, as for a finished turn), and a session
  binding minted with the lease's creation time as `iat`;
- the `cortex` spec's `poolKey` entry is a digest of the handed-off env, not
  the random one-use handoff path.

Still per turn, so they prevent reuse while present: an attached iOS/Android
device (its capability is in the `cortex` env), CapForge (its MCP ships in the
private app package), AI Trader (attached only to prompts that mention the
trading skill), a permission-mode change, and a brand-new chat's first turn
(its thread uses the dynamic Concierge transport and has no native automation
MCP), whose process is replaced on the second turn.

**Codex home.** Cortex uses one Codex home, `CODEX_HOME_DIR` in `lib/paths.ts`
(`~/.codex`): it reads sessions, user MCP config and the account email there
and pins the app-servers it spawns to it even when the parent process has no
`CODEX_HOME`. (The Remote Control manager still
follows `CODEX_HOME`, like the machine-level daemon it controls.) A `CODEX_HOME` inherited from the shell
that launched Cortex is ignored with a one-time warning, because Codex would
otherwise write chats where Cortex never reads them ("The requested session
page was not found"); an explicit `codexHome` option (Meta, Local) or a
caller-supplied generic environment cannot redirect that state. Codex login
checks and Cortex-managed MCP commands use the same canonical home; Remote
Control remains the documented machine-level exception.

### Storage and parsing

`lib/engines/codex.ts` recursively indexes rollout JSONL and optional `.zst`
files. It first parses bounded headers to list many sessions cheaply and fully
parses only a small number of recent rollouts. Full normalization is in the pure
`lib/session-transcripts/codex-parser.ts`; `codex.ts` supplies the host-only
filesystem/cache, title, attachment, pricing, change-summary and MCP-UI hooks.
`lib/engines/codex-project.ts` owns the shared catalog/rollout/page project
identity. SQLite cwd values and Windows verbatim paths are normalized before
slug generation; the existing `~/Documents/Codex` Chat grouping applies on
every read path. A genuinely unrelated project slug remains rejected.

**Paginated history segments.** A Codex `thread/revert` (Cortex Rewind, Codex
Desktop's rewind/edit) never edits a rollout. It writes
`rollout-<ts>-<threadId>_<segmentId>.jsonl[.zst]` whose `session_meta.payload`
has `history_mode: "paginated"` and `history_base: {thread_id,
end_ordinal_exclusive, end_byte_offset}`. The thread's history is the base file
before `end_byte_offset` followed by the segment's own records; the base id is a
thread id or an earlier segment id, so segments chain, and Codex only appends
to the newest segment. `lib/engines/codex-history-chain.ts` owns this:
filenames map to their thread (segments are never their own sidebar row, in
both the reader listing and the session catalog, and keep the root prompt as
title), the newest segment is the thread's file (`getSessionFilePath`), and a
chain is resolved with bounded depth, cycle detection, a record-boundary check
at each offset and an ordinal cross-check. The full reader, the page worker,
the fork source and lifecycle repair read a Cortex-owned effective file
`<state root>/codex-effective-history/<home hash>/rollout-effective-<threadId>.jsonl`
(0600): the head's `session_meta`, then each link's records. A growing head is
appended incrementally; any other change revalidates and rebuilds atomically,
and the file keeps the head's mtime for lifecycle leases. Its state is shared
across Next module copies through `globalThis`, so its revision stays stable.
An unresolvable chain degrades to the segment alone and logs
`[codex] history segment chain unresolved` once with the reason. A turn
abandoned in a segmented thread is repaired in the head, never the effective
file. Deleting a session removes the rollout, every segment and the effective
file. JSONL export (`/export?format=jsonl`) uses `getSessionExportFilePath`,
which returns that effective file, so a reverted thread exports its whole
history rather than only the newest segment. A segment without `history_base`
is a whole fresh history and is read in place. `bun run verify:codex-history-segments` covers plain, chained, `.zst`,
base-less, damaged-offset, cycle and ordinal-mismatch fixtures.
The separate transcript worker invokes the generated copy of that pure parser
through a checked descriptor. The generated parser manifest uses exact POSIX
relative paths on every platform; the host validates those portable identifiers
before resolving files with native paths and checking SHA-256. This keeps Windows
history loading compatible with artifacts built on either Windows or macOS.
History-chain materialization decodes `.zst` parents with Node's bounded native
Zstandard implementation when available and retains the existing `zstd` CLI
fallback for older runtimes, so Windows does not require a separately installed
decoder while existing macOS installations keep their current fallback.
Its digest probe returns only a semantic digest,
counts and cache accounting; its internal `read_page` probe reads the same
normalized/provenance cache and returns a 2 MiB-bounded page DTO. That DTO emits
one stable item envelope plus lossless UTF-8 fragments for oversized visible
text, reasoning, serialized tool inputs, or image URLs, with chronological
update positions. Exact same-revision requests coalesce and the worker retains
only its logical normalized LRU, never a transcript body in the host response.
Plain JSONL page sources may be up to 256 MiB. The worker streams their records
with one 16 MiB maximum per complete plain or decompressed JSONL record; larger
records fail closed as `record_too_large`. That finite record ceiling is applied
equally to full, incremental, and zstd reads and is part of parse/cache identity.
The worker also fails closed when the reduced normalized transcript plus
incremental state exceeds its independent 128 MiB cache budget. Compressed
rollout decoding retains its separate 70 MiB ceiling. This separation permits verbose discarded
tool/event records to page without turning the source-file limit into a memory
allocation budget. The normal page path performs no extra full-rollout hash or
generated-artifact directory scan; exact-session SHA-256 preservation checks
belong to explicit verifier/debug runs only.
Protocol v6 uses exact BigInt-derived decimal device/inode IDs for root/file
authority, descriptor checks, cache keys and rotation classification. This
accepts large NTFS IDs without rounding or weakening replacement checks. The
provider's existing file-revision format remains unchanged. Same-revision jobs
coalesce only when their complete root/file capabilities match.
The worker also retains worker-only incremental state. A stable append resumes
at the previous complete-record offset, carries an incomplete UTF-8/JSONL tail
forward, and verifies bounded fixed/tail guards; 64 KiB append verification on a
50 MiB rollout reads no more than the delta plus 256 KiB. A fresh full parse is
used and classified for rewrites, truncation, rotation, compressed input, guard
mismatch, excessive overlap, or incremental failure. Full and incremental
goldens retain message/tool/reasoning/usage/lifecycle/provenance order.
The dedicated page route derives matching rollout/root authority from bounded
metadata and passes only that authority into the worker; the ordinary session
GET remains on its existing full-reader contract. The worker has no host hooks.
The route re-prices the
pure parser's existing token buckets using the same host pricing policy as legacy
reads, and materializes shared attachment/text/local-image policy directly for
unfragmented fields; fragmented selected text/image fields use a bounded
whole-field worker fact and are transformed before being re-fragmented. A
bounded MCP completion candidate is the one exception at the route
boundary: the worker exposes it only as a host-validated update fact, and the
route materializes it into the existing content-addressed MCP-UI reference while
discarding the candidate before JSON serialization. Current Codex rollouts write no
`mcp_tool_call_end`, so the candidate is read from what an `exec` script printed
(`function_call_output` / `custom_tool_call_output`). When truncation cut the
HTML, the candidate is uri-only and resolves through the pointer the MCP-UI cache
wrote while the turn was live; a script that printed no resource leaves no page. A turn's serialized tool
inputs are likewise returned only as a bounded target-item fact, which the route
converts through the same host change-summary policy as legacy reads before the
fact is removed.

The worker's page source also carries only parsed cwd/session plus persisted
active-turn state and bounded open-turn IDs. The route rechecks matching
metadata revision before publishing, resolves a bounded rollout or Codex-index
title, and reconciles lifecycle with the host's provider-scoped owner PID claim
and rollout lease. A recovery write changes the rollout and forces one fresh
initial-page read; cursored reads fail stale. Failed recovery or a compressed
archive remains explicitly unavailable instead of being reported inactive. This
representation has a distinct revision from page generation, so
title/lifecycle/settings changes do not discard complete transcript rows.

Page selection measures the full requested range once when it fits the byte
budget and uses binary search only when it does not, instead of serializing each
growing prefix. Identical in-flight page reads share one worker job, keyed by
complete file/root authority, revision, selector and budgets. Readers cancel
independently; the job cancels when all readers leave. Host reconciliation stays
per request, so title/settings/lifecycle facts are not cached by this mechanism.

Codex-format token headers first use a revision-valid cached rollout or read at
most the final 1 MiB of plain JSONL for an authoritative `event_msg/token_count`.
Partial leading records and concurrent file changes are rejected. Compressed
stores or absent/invalid recent facts retain the legacy reader fallback. Context
GET skips full transcript loading/estimation when provider facts are available;
token semantics and compaction policy are unchanged.

An optional Codex-family cold-open preview reads at most the final 1 MiB of
plain JSONL after the ordinary provider/root authority check. It publishes only
the last visible user turn and subsequent complete records, bounded to 512 KiB.
If a long active turn's user boundary is outside that tail, the preview may use
the most recent complete standalone assistant text record instead; orphan tool
calls/results are not previewed. Missing safe text, compressed files, partial
records, oversized output or file changes fall back to the canonical page path.
The preview is display-only: no
cursor, settings or lifecycle authority is granted. The full worker read runs
concurrently; the bridge publishes only fully resolved windows and gates Send
until the opening request has applied fresh session settings. A source-changed
409 during opening retries at one-second intervals while that navigation lives.
Whole-field reads compute their generation directly, without rebuilding and
fragmenting the entire transcript for each field. Recent field lookups traverse
provenance from the tail and skip non-image items for image requests. Initial
page reads can retry one field-reconciliation race inside the host; revision
validation still rejects mixed page/field generations.
The observer recognizes typed `409 page_cursor_stale`/`page_source_changed`,
refreshes the latest generation and retries older history with its new cursor
once. A pending user request preserves its deeper requested range during that
rebuild. Repeated conflicts/errors remain visible and navigation aborts recovery;
there is no unbounded immediate retry or acceptance of a stale cursor.
One user-requested older-history load may follow up to twelve bounded cursor
pages or eight seconds until it crosses an earlier user-turn boundary. This
prevents fragments, updates and tool calls from consuming one scroll gesture
without visible semantic progress. The renderer exposes same-turn progress and
a Continue fallback when that safety budget is reached; fragment-repair
backfill remains a separate one-page-at-a-time path.
Image whole-field facts can return the private `field_passthrough` certificate
when every image URL in the item is already an HTTP(S), data or `/api/` URL.
These are identity transformations under host image policy: their original
bounded fragments pass through without copying complete data URLs into the
512 KiB materialization budget. Local-file/mixed image sets still require host
policy; no response-size or text-materialization limit is raised.

Important parser rules:

- only actual call event types become tool cards;
- output/status events must not become fake `tool {}` calls;
- `phase` is preserved so `final_answer` remains visible and `commentary`
  remains work detail;
- public `agent_reasoning` summaries become thinking rows, with legacy
  `response_item/reasoning.summary` fallback and turn-scoped cross-format
  de-duplication;
- `task_started`, `task_complete`, and `turn_aborted` provide read-only active
  lifecycle state, including turn-ID handling for forked/multi-agent rollouts;
- hidden environment, recommended-plugin, and repository `AGENTS.md` context is
  not shown as user content or used for session titles;
- token events are normalized into message usage; and
- local file images are proxied through the guarded local-file route.

Portable local-provider forks use the provider's full server-side session read
only during an explicit preparation request. The server rejects an active
parent, binds provider/home/slug/session plus descriptor revision and completed
prefix digest, and stores only visible `{role,text}` history. On the first child
turn, the target receives a budgeted whole-turn excerpt inside untrusted hidden
runtime memory while the current user command remains the actual prompt; later
turns resume the adopted provider session without the bootstrap. A returned ID
is not enough: the route rereads the exact target before publishing the durable
receipt/adoption event. The portable registry covers all seven local engines;
native modes remain disabled until exact-cutoff, child-ID and resume certificates
exist. Fixture 49-pair preparation is not a substitute for per-provider live
source/target certificates. The production source-adapter verifier uses each
real engine (no injected fake engine) against an isolated provider-owned store:
all seven resolve a regular exact source, retain a canary past the 240-message UI
cap, and leave the parent byte-identical. Antigravity forwards `full:true`, uses
the CLI brain JSONL for writable `agy` parents, accepts exact agent/IDE imported
files only as read-only parents, and rejects separator escapes, source symlinks,
and parents currently owned or quarantined by the process turn gate. Live secondary-provider
source and target certificates remain separate readiness-dependent evidence.
The same isolated verifier crosses those real sources with all seven target
identities and proves 49 target-bound bootstrap, exclusive-dispatch and durable
adoption contracts; it does not substitute a synthetic receipt for a live
provider first-send/resume certificate.

For a Codex, Meta, or Local **session** GET, once the target rollout is known,
Cortex resolves the canonical cwd from that exact rollout rather than running a
second project-level metadata scan merely to answer a session-level question.
Cold target discovery can still list up to the current rollout metadata cap and
walk the provider tree for a session outside that list. The resolver requires
the sidebar slug to match the rollout and returns no cwd for an existing
mismatched session. Project operations retain the separate unique-cwd rule: a
project slug with sessions from multiple directories remains ambiguous rather
than choosing one session's directory. The parsed-rollout cache also includes
file identity and ctime, so an atomic replacement at the same path cannot reuse
the former parsed object.

Each Codex-format store retains at most 64 parsed entries under a default
32 MiB source-byte budget (`CORTEX_SESSION_PARSED_CACHE_MB`); Codex, Meta and
Local still have separate budgets. The existing eviction policy retains one
oversized entry, and source bytes do not measure retained heap. Fork/export
readers can reparse an evicted rollout and still return the full history.

Large plain Codex/Meta/Local reads (at least 1 MiB source) iterate a fixed
descriptor snapshot through the same canonical two-pass normalizer/host hooks,
instead of retaining the whole source string and split array. Descriptor/path
identity is checked before and after; compressed/small reads keep the original
path. A source revision race falls back to the legacy immutable-string snapshot,
so an external append does not become a false missing-session error. The
line-only normalizer does not encode every line for unused byte coordinates;
paged/incremental readers retain their actual descriptor-backed provenance.
Turn, compact, goal and fork/export facades remain synchronous. Large
HTTP JSON replies stream with backpressure without becoming one huge host
string; small cacheable DTOs retain native serialization. The separate pure page
worker releases its heap/cache after 60 idle seconds and recreates itself on
the next job, preserving active work, queued requests and canonical page content.
Its cold-start timeout yields once for a `ready` message delayed by a blocked
host event loop and retries one fresh worker inside the existing job deadline;
a permanently unavailable worker remains bounded and fails explicitly.

Codex session GET supports `limit`/`before` pagination, an opaque rollout
revision, session-specific canonical cwd resolution, and representation-specific
conditional requests. Provider-aware session GET/PATCH/POST/DELETE settings use
the provider/home/session scoped row with unambiguous legacy fallback, so a fork
child cannot share settings with the same ID in another provider home. After a
target rollout has been parsed, unchanged
conditional reads use its identity-checked cached summary before invoking the
full transcript parser. The representation tag includes the title, cwd, message
count, active lifecycle state, effective session settings and page selector; a
changed rollout, title index or settings row falls through to a canonical read.
The returned rollout revision uses the same device/inode/size/high-resolution
mtime/ctime fingerprint as the parsed cache, so ordinary atomic replacement and
in-place writes invalidate a previous representation. Active-WAL query cost and
the full conditional-read latency matrix remain qualification work in the
session-performance plan.

The legacy session GET also retains serialized inactive Codex/Meta/Local/Claude
responses as raw JSON bytes in one process-wide 64 MiB/256-entry LRU, with a
4 MiB per-body admission ceiling. Larger responses use canonical readback without
retention. An identity/revision/title check plus the exact representation ETag
inputs validates each hit, including
effective settings and `limit`/`before`; parsed-cache eviction does not invalidate
unchanged response bytes. Hits skip the full reader and serialization. Owned or
observed active turns and compaction bypass admission; settings, rename and
delete handlers release retained bytes. Worker pages and continuous renderer
history are unchanged.

### Session titles

A rollout carries no title field of any kind, so a Codex session name is
resolved in three steps, Codex-only — no other provider reads any of this:

1. `threads.name` from the newest `<codex home>/state_<n>.sqlite`, which is the
   short name Codex's own app-server generates and its own UI shows. Only
   sessions a person ran in Codex itself have one; headless turns Cortex starts
   leave it null. It is provider-owned internal state with a versioned filename
   and no schema guarantee, so it is opened strictly read-only, scoped to the
   store's own Codex home — keeping the isolated Meta harness on its own index —
   and every failure is silent. `thread/name/set` also appends
   `{id, thread_name, updated_at}` to `<codex home>/session_index.jsonl`; the
   last line for an id outranks `threads.name`, because a rename can reach that
   log while the sqlite column stays empty (seen on a user's working session,
   which then never showed its new name). When the log names a thread whose
   `threads.name` is blank, Cortex fills that column with Codex's own rename
   statement (`UPDATE threads SET name = ? WHERE id = ?`, narrowed to blank
   names) — after each Cortex rename and, off the read path, once per thread
   when a catalog read finds the gap. It never inserts rows, replaces a name or
   touches other columns (`lib/engines/codex-thread-name-repair.ts`).
2. A title derived from the first user message that is not injected context.
   Entries are assembled across reads rather than cut at a byte window: a
   rollout's opening `session_meta`, developer instructions, injected context,
   and `world_state` run past 130KB, and a message carrying a pasted image is
   another ~120KB, so a fixed window used to split that one entry and lose the
   title entirely. The attachment preamble Codex prepends is stripped so the
   title is the request under the "My request" heading rather than the
   boilerplate heading above it.
3. The truncated session id.

The list and the session GET apply the same three steps, so a session reads the
same in the sidebar and in the header it opens into.
`scripts/verify-codex-title.ts` covers these steps.

Session rename uses the pinned Codex 0.154 app-server method
`thread/name/set` with `{threadId,name}` after the normal experimental-capable
initialize handshake. A throwaway isolated-home probe returned JSON-RPC
`-32600` (`thread name must not be empty`) for `name:""`; therefore Codex and
Meta resets are rejected rather than adding a second Cortex title source. Meta uses the same method with
its isolated `META_CODEX_HOME`, credential proxy environment, and blocked
secret set; it never writes the user's Codex index. The thread-name caches and
provider project caches are invalidated before the post-mutation catalog scan.
Local, Grok, Kimi, and Antigravity have no supported provider-native title
write contract, so their session display names remain in Cortex's owner-only
`display-names.json` store.
For an adopted fork, every successful Cortex rename additionally records a
fork-owned `display.json` boolean marker. The marker is not another title source:
it only prevents the sidebar's generated `<parent> (fork)` label from overriding
an explicit rename after native catalog readback collapses `title` and
`derivedTitle`. A supported reset clears it.

### External-client live following

When an open Codex task records a fresh unmatched `task_started`, the renderer
polls its rollout-backed session GET once per second. The response `ETag`
covers the rollout revision, effective page, lifecycle state, and session
settings, so unchanged reads return `304` without serializing the latest page.
Polling does not overlap, pauses during a Cortex-owned send, is generation-
guarded across task switches, and refreshes when the window regains focus.

The active marker has a 24-hour freshness lease evaluated on every read. This
prevents old rollouts left without a terminal event after a crash from
permanently disabling the composer while remaining conservative for long
external work.

The provider-owned rollout is the synchronization boundary. Cortex does not
attach to undocumented desktop/IDE IPC or inherit control of the other
client's process. Provider activity therefore remains separate from Cortex's
`responding`/turn-control registry: external work keeps its chronological rows
expanded and disables concurrent send, but exposes neither Stop nor steering.
The continue route repeats the persisted-active check before and at stream
startup; a race is rejected with `codex_external_turn_active`, and the renderer
rolls back its optimistic prompt while preserving the draft.

A Cortex-owned turn reopened after its original renderer stream was abandoned
is a third state, not external work. Runtime readback restores the exact
Stop/steer owner while the selected Codex/Meta view polls the persisted worker
page once per second. The renderer keeps `responding=true` for ownership but
uses an explicit reattach identity to permit that one reader. Ordinary attached
NDJSON turns still exclude worker polling, and Meta follows the same isolated
Codex-harness rule. Local is not yet qualified for this mounted reattach path.

### Turn execution

`lib/engines/codex-app-server.ts` owns app-server JSON-RPC. It starts or resumes
threads, starts turns, streams deltas/items, exposes approval requests, injects
optional MCP servers, and returns the provider thread ID as the session ID.
Durable Codex, Local, and Meta turns use a dedicated app-server process and do
not resolve or reject until its process tree is proven terminated; this releases
the provider rollout's single-writer lock before another resume can begin and
keeps rotating turn-capability tokens out of reusable processes. Only an
explicitly new ephemeral thread may reuse an initialized process by spawn
identity, one turn at a time, with five-minute idle eviction. Any failed RPC or
Stop/interrupt kills that process instead of returning it to the pool.
Installed product MCPs are part of that per-spawn identity. Sweet Wallet
Dashboard adds `sweet_wallet_dashboard` and Web3 Accountant adds `web3_accountant` only
while the respective App Store flag is installed; their spawn specs are
included in the pool key so a Codex, Meta, or Local process cannot be reused
across an install/uninstall boundary. Sweet's child receives only a loopback
bridge URL/token and exposes six fixed read views against the app currently
selected in the dashboard's top tabs. Web3 Accountant's child receives only the
fixed hosted origin and exposes three bounded public-wallet report tools.
Neither child receives saved wallet credentials or a generic URL/write surface.
Sweet profit-wallet updates use a separate product-window-only renderer token
and are not exposed through the MCP child or any local provider configuration.

For a current named trading request, the installed AI Trader app is one of
those per-spawn servers, so the active Codex (or isolated Local) model receives
product instructions and tools rather than a copied prose-only capability hint.

For ordinary native Codex chats, the route passes the exact Fast tier ID
advertised by the selected live model, or the app-server `default` sentinel for
authoritative Standard speed. `lib/engines/codex-app-server.ts` puts it only on
`turn/start.serviceTierForTurn`; it is never part of `thread/start`,
`thread/resume`, process-pool identity, `extraConfig`, compaction, or
`~/.codex/config.toml`. Meta and Local app-server transports, ChatGPT Web models,
realtime speech threads and headless callers do not inherit the field. A tier
An older or unverified app-server receives no new tier field. A tier rejection
is terminal for that request; Cortex does not retry the prompt at Standard
speed. A paired Remote Control daemon receives the same field on its
ordinary Codex `turn/start`; daemon selection and ownership remain unchanged.

Stop and timeout first send `turn/interrupt`, then the process is torn down
(`stopProviderTurn`). Codex drops an interrupted agent message from the rollout,
so Cortex waits for the turn's terminal event and re-adds the text that had
streamed as an assistant message through `thread/inject_items`; the transcript,
the ChatGPT app and the model's next turn then all keep it. Each step is bounded
(3 s) and best-effort; a failed turn (not a Stop) keeps no partial reply.

Codex app-server also exposes the native goal operations used by the engine and
a native steering target containing both thread ID and expected provider turn
ID. The app-server process must remain alive for steering.

Its context adapter resumes the persisted thread before sending the native
`thread/compact/start` RPC, waits for the matching compaction turn's terminal
notification, and listens for `thread/tokenUsage/updated` when available. The
Local and Meta providers reuse that adapter with their isolated Codex homes and
provider bridges.

`lib/codex-cli-auth.ts` handles auth status/errors. `lib/agent-models.ts` reads
the live Codex catalog and adds explicitly supported preview fallbacks when the
installed CLI has not yet advertised them.

### Remote Control (ChatGPT app)

With Codex Remote Control on, the Codex CLI's app-server daemon serves the
user's `~/.codex` threads to paired ChatGPT apps. A thread the daemon has loaded
holds its rollout writer, so `runAppServerTurn`, compaction, goal and rename
operations on it connect to the daemon socket instead of spawning
(`daemonClientForThread`); Stop becomes `turn/interrupt`, and
`serverRequest/resolved` withdraws an approval another client answered (the
engine's `onApproval` receives an abort `signal`). Per-spawn MCP servers do not
apply on that path. The daemon's error wording `thread … already has an active
writer` (without the older `thread-store conflict:` prefix) also maps to
`codex_thread_writer_conflict`. See `FEATURES.md` (Codex Remote Control).

### ChatGPT Web models (GPT x Codex App Store app)

Codex models whose slug starts with `chatgpt-web/` are not an `EngineKind`: they
are ordinary Codex turns whose app-server process is routed to the installed
`gpt-x-codex` app (`lib/chatgpt-web-app/`, sibling repository
`thisiscortex/cortex-app-gpt-x-codex`). `runCodexTurn` asks the app's managed
control service for readiness (`POST /cortex/runtime`, which starts the app's
hardened launcher hidden), then passes per-process `-c` overrides:
`openai_base_url` pointing at the app's loopback Responses daemon, the pinned
realtime WebRTC base URL, and the account row's `model_context_window` and
`model_auto_compact_token_limit`. Nothing is written to `~/.codex/config.toml`;
rollouts stay in `~/.codex/sessions`. Stop also calls the app's
`/cortex/interrupt`, because closing Codex's HTTP stream does not end the ChatGPT
browser generation. Manual compaction of a ChatGPT Web session uses the same route.

**Exposure boundary.** ChatGPT Web models are for Cortex's own chats only:

- Engine turns require `RunTurnInput.chatGptWebAccess === 'cortex-chat'`, set only
  by `app/api/session/new`, `app/api/session/[slug]/[sessionId]` and
  `app/api/error-fix`; council, voice delegation, OpenBot AG-UI and any App Store
  path get `CHATGPT_WEB_SURFACE_FORBIDDEN`.
- `runHeadlessStructuredInference` (App AG-UI `llm:invoke`, CRM, AI Trader) refuses them.
- App AG-UI `selection()` substitutes Cortex's native default Codex model when the
  saved Codex default is a ChatGPT Web model.
- `getAgentModelCatalog` never lists them. Only `getSelectableAgentModelCatalog`
  (model picker and settings validation) and `resolveAgentTurnConfig(..., { cortexChat: true })`
  append them after native rows, so default models stay native.
- `appServerArgs` refuses to spawn an app-server for a ChatGPT Web slug without its route.

Errors carry `CHATGPT_WEB_*` codes (`lib/chatgpt-web-app/errors.ts`). Browser-only:
the model cannot call local tools. Verify with `bun run verify:chatgpt-web-app`.

## Local LLM provider

The Local provider does not implement a new agent protocol. It reuses an
isolated Codex app-server as an agent harness and translates its Responses-style
requests to a configured OpenAI-compatible `/v1/chat/completions` endpoint.

### Components

- `lib/local-llm.ts`: base URL normalization, endpoint/model probes, settings,
  chat-model filtering.
- `lib/local-llm-runtime.ts`: discovery, start/install, and model installation
  for Ollama, LM Studio, and llama.cpp across platforms.
- `lib/local-llm-model-catalog.ts`: runtime-specific curated model IDs and
  friendly aliases shared by the UI and Cortex agent capability.
- `lib/local-llm-install.ts`: read-only planning, scoped confirmation, async
  install jobs, activation, progress recovery, and post-install verification.
- `lib/local-llm-tool-probe.ts`: shared OpenAI-compatible tool-calling probe used
  by the UI and agent install paths.
- `lib/local-llm-adapter.ts`: loopback protocol adapter.
- `lib/engines/local.ts`: isolated Codex home, transcript reader, turn runner,
  goals, optional computer-control injection.

The isolated home under `.local-llm/codex-home` prevents local-model rollouts
and auth/config from mixing with cloud Codex.

The isolated Codex app-server receives `cortex_automations` through the same
TOML MCP override mechanism as other Codex MCP servers. Created tasks retain
`provider: "local"`, so Electron recreates the configured Local LLM session
rather than invoking a cloud Codex session.

The endpoint must provide `/v1/models` and `/v1/chat/completions`. Tool-call
quality depends on the serving runtime and model. Cortex can probe tool support,
but a successful text response does not prove reliable agent behavior.

The ordinary Cortex MCP additionally exposes `local_llm_plan_install`,
`local_llm_confirm_install`, `local_llm_install_status`, and
`local_llm_cancel_install`. The first tool is read-only; confirmation is bound
to the originating Cortex capability/session and starts a background job. The
agent path defaults to preserving the active model and uses only catalog-backed
runtime/model mappings.

For typed Cortex-window turns, the same MCP exposes `session_handoff` and
`session_usage` using its existing launch capability and approval turn ID.
Handoff requires a separate mandatory Allow card, emits a turn-scoped stream
event, and the renderer prepares the fork/continuation after `done`; Stop drops
the queued request. Usage resolves only the calling turn's provider/session and
reads one transcript through the Usage scanner. Neither tool is exposed to the
realtime voice MCP surface.

The typed-turn MCP exposes `session_settings_read` and `session_settings_set`
(`app/api/session-settings/mcp/route.ts`). The set tool changes only
`computerControl`, `obsidian`, `capforge`, `rea`, `ponytailMode` and
`chromeDevToolsTarget` for the calling session, behind one mandatory approval,
by re-using the session PATCH route. `permissionMode` is deliberately not
settable by the agent. `composer_open_file_picker` sends a `composer_open_files`
stream event after a mandatory approval; the renderer
(`components/session-workspace/composerRequest.ts`) opens the composer file
input, which Chromium only allows within seconds of the user's approval click.
`computer_permissions_read` (read-only) reports Cortex's own macOS Accessibility
and Screen Recording grants (`granted`/`denied`/`unknown`; `unknown` is a failed
probe, never a denial), and `computer_permissions_open` (`accessibility` or
`screen-recording`, one mandatory Allow card) asks the Electron bridge
(`/api/computer-control/cua/reveal-permission`, `lib/cua/permission-bridge.ts`)
to trigger the native prompt or open that System Settings pane for Cortex. The
agent cannot grant anything itself; it is told to enable `computerControl` and
open the pane instead of listing manual steps, then confirm with the read tool.
Status is read in the Electron process (no driver install needed); an already
granted target returns `alreadyGranted` without a card, and if the native SDK
cannot open the pane `electron/main.js` falls back to the Settings deep link.
macOS only.
Tools attach at turn start, so changes apply from the
next user message. Neither tool is exposed to voice or subagent surfaces.

The same authorized typed-turn surface exposes `mcp_list`, `mcp_add`,
`mcp_remove`, `mcp_confirm` and `mcp_cancel` for Claude, Codex, Antigravity and Meta (API-key or Muse Code subscription) turns
(`app/api/mcp/agent/route.ts`). Provider selection is host-owned from the active
turn; mutations update that provider's user-global MCP configuration. A window
uses one mandatory Allow/Deny/Reply-in-chat card with the exact command/URL,
masked env values and global-scope warning. Windowless and Reply-in-chat flows
return a ten-minute pending id. Confirmation requires a later user-initiated
turn for the same session; same-turn, automatic, child, foreign, expired,
changed and replayed confirmation is refused, and a pending change applies once.
Voice and delegated subagent workers do not advertise these tools. Claude reads
the update on its next CLI turn; Codex/Meta need a new chat after app-server
configuration reload/restart, which the tool never triggers.
Antigravity lists its persistent configuration and runs native `agy mcp`
stdio/HTTP add/remove against that baseline while preserving the active turn's
temporary MCP bytes. Turn completion/Stop restores the updated baseline; the
next message loads changes. Both stdio and HTTP additions are supported; native HTTP entries reject process env variables before confirmation.
Muse Code receives a session-bound management-only MCP worker (five tools),
not the full core bundle. The engine marks its runtime, so configuration goes
to native Muse user settings through `muse mcp add-json/remove --user`, never
to the Meta API-key app-server. Persistent workers resolve the current active
turn on each request and cannot mutate outside one. Warm follow-up turns retain
the existing session worker; a new pooled host receives a fresh handoff override.
Changed Muse settings
retire the warm host for the next chat. Local, Grok and Kimi remain unsupported.

The typed-turn MCP also exposes `session_delegate_start`,
`session_delegate_wait`, `session_delegate_read` and
`session_delegate_cancel`. Delegation starts fresh child sessions through the
shared `Engine` interface while the parent remains active. Each child has its
own turn identity and provider transcript and receives none of the parent's
hidden capability bundle; its only Cortex capability is a Cortex MCP minted for
the child's own turn id (read tools plus nested delegation within the depth and
tree budget, no browser, device or mutation tools, approvals shown on the
parent turn). Read children use Plan mode and may run concurrently;
write children inherit the parent permission mode and run sequentially in the
host-resolved parent cwd. Parent readback contains bounded final replies,
status, errors and canonical child identity.

Delegation children and Council members share one lifecycle in
`lib/child-turn/run.ts`: a fresh-session turn-gate lease that follows the
provider's canonical session id (a collision fails the turn), an active-turn
registration (running list, Stop, provider CLI update guard) and unconditional
cleanup. Callers keep their own prompt, permission mode, cwd and model policy.
Council members additionally disable provider browser access and record the
`council` session-metadata origin; their persisted sessions are still deleted
after the run.

The capability-bound typed-turn surface also exposes the core host tool group
behind `POST /api/cortex-tools`: Knowledge Graph reads, account-local
usage/quota reads, provider CLI status/approved update receipts, session
rename/pin/project display mutations, blank workspace draft opening,
credential-free tooling inventory, approved Council jobs, and read-only Cortex
update status. These tools are absent without both the host capability and the
active approval-turn identity. Commands, credentials, MCP URLs, skill paths,
Council prompts/results, and updater logs never enter Sentry metadata.

For example, the catalog recognizes the Hugging Face
`Qwen/Qwen3.8-27B` identity and maps it to LM Studio's `qwen/qwen3.8-27b`, an
Ollama `hf.co/...Q4_K_M` GGUF reference, or an allowlisted direct GGUF URL for
llama.cpp. These are quantized/runtime-compatible artifacts; the source
Transformers/safetensors repository is not passed directly to Ollama or
llama.cpp.

Local is explicitly not steerable. Both UI and server reject it during an
active turn.

## Antigravity provider

`lib/antigravity-store.ts` merges three kinds of history:

- `agy` CLI conversations used for writable turns;
- Antigravity agent conversation stores; and
- Antigravity IDE stores/brain logs imported as read-only history.

Imported session IDs are marked (for example, `import:`) and must not be sent as
resumable writable sessions. The provider runner enforces this boundary before
auth discovery or process launch and returns `409` with
`code: "antigravity_session_read_only"`; the renderer's read-only state is not
the security boundary.

The session catalog independently scans all three roots without parsing full
imported DB/PB conversations. Writable `agy` rows use its cwd cache; agent and
IDE rows use at most 512 KiB of their brain JSONL metadata and retain the
`import:` prefix. Missing bounded cwd metadata keeps coverage partial and places
the row in an explicit source fallback project rather than silently dropping it.

`lib/usage/antigravity-quota.ts` reads the CLI's built-in `/usage` command in
JSON print mode, accepting only a successful zero-turn result. Subscription
remaining and reset times come from its named model groups; transcript token
estimates do not define account quota. Unsupported/older CLIs and failed reads
show unavailable or retained stale limits without changing sign-in state. Burn
omits Live/Outdated badges; hover details retain the reading's source/time.

`lib/antigravity-cli-runner.ts` invokes `agy`, discovers/persists the durable
conversation ID from logs/cache, and temporarily patches the Antigravity MCP
config for enabled Cortex servers (computer control, native scheduling, and
installed products including the read-only Web3Intelligence Earning Dashboard and Web3 Accountant). It restores
the previous bytes and mode after the turn.
Because `agy -p` has no separate hidden-context input, Cortex still sends fork
bootstrap and other untrusted per-turn memory inline for model continuity;
`lib/antigravity-store.ts` removes those host-owned wrappers only at normalized
readback and never rewrites the provider transcript or excludes its input-token
cost.
`agy models` remains a cached setup/catalog probe and runs in the background on
a first turn: a timeout or transient catalog failure cannot delay or block a
real `agy -p` turn. Once a completed probe explicitly shows that the CLI is
missing or signed out, later turns fail fast with that concrete reason.
Current Agy builds emit `<stable id><TAB><display name>` rows; Cortex passes the
display-name column accepted by `agy --model`, while retaining compatibility
with older one-column output. Turn completion invalidates provider inventory
caches, and exact session cwd resolution reads the provider's session→cwd cache
directly rather than relying on a possibly stale project grouping.

Cortex now resolves CLI history through its own session metadata first, then
the latest-conversation cache and durable `trajectory_metadata_blob.data`
workspace URIs in each conversation DB. Imported DB history also reads that
workspace metadata before the legacy step parser. This prevents absent cache
entries or tool-path heuristics from grouping known sessions into home or
unrelated tool directories. The session catalog uses the same app/DB evidence;
genuinely missing workspace metadata keeps coverage partial.

Steering uses interrupt-and-resume only after Cortex can prove the conversation
ID is resumable. Model reasoning tiers are encoded in the model display names
rather than a separate reasoning picker.

## Grok provider

`lib/grok-store.ts` reads and manages Grok Build sessions. The primary live
path uses `lib/grok-acp-runner.ts`:

- starts a Grok process exposing Agent Client Protocol;
- initializes/loads one durable session;
- keeps the process and session alive for the logical Cortex turn;
- translates ACP updates into Cortex deltas/message/tool/thinking events;
- routes permission/approval interactions; and
- implements steering by canceling the active ACP prompt and sending the new
  prompt on the same connection, while discarding late canceled output.

`lib/grok-cli-runner.ts` owns CLI spawning/config helpers and temporary Cortex
MCP registration for computer control, native scheduling, and installed product
servers including the read-only Web3Intelligence Earning Dashboard and Web3 Accountant.
`lib/grok-cli-auth.ts` owns install/login status and model discovery.

Antigravity additionally lists the bundled `mcp-creator` skill in its composer
through `/api/skills`. `runAgyTurn` adds its resolved bundle path as hidden runtime
guidance only for `/mcp-creator`, `/mcp creator`, or the Create with AI bootstrap.
It does not install that skill into unrelated provider roots. `/mcp` is handled
by Cortex before draft creation or an existing-session send and opens the
Antigravity-specific Store/configuration/My MCPs surface. Store uses the running
macOS Desktop's `GetAvailableCascadePlugins` language-server RPC with OS/search
fields, matching Desktop's own Add MCP Servers flow. It is a live read-only
catalog, not Gemini CLI configuration or Cortex's generic MCP directory. Desktop
must be running to browse; installation remains provider-owned.

## Kimi provider

`lib/kimi-store.ts` reads and manages durable Kimi Code CLI sessions from
`~/.kimi/sessions`, using `~/.kimi/kimi.json` to map workspace hashes back to
their real cwd. The live turn path uses `lib/kimi-acp-runner.ts`:

- starts `kimi acp` and speaks ACP JSON-RPC for one logical Cortex turn;
- creates or resumes one durable session, with per-session MCP injection for
  computer control and installed product servers including the read-only Sweet
  Wallet Dashboard and Web3 Accountant;
- translates ACP updates into Cortex deltas/message/tool/thinking events;
- routes Kimi permission requests through Cortex approvals;
- keeps Plan mode synchronized with a dedicated `/plan on|off` prompt on the
  same ACP session; and
- implements steering by cancelling the active ACP prompt and sending the next
  prompt on that same connection.

`lib/kimi-cli-runner.ts` owns CLI/home/cwd setup and per-turn MCP assembly.
`lib/kimi-cli-auth.ts` owns install/login status and live model discovery.
Kimi first-install flows invoke Moonshot's fixed official `code.kimi.com`
bootstrap script on macOS/Linux or Windows. That vendor script installs `uv`
before installing Kimi Code CLI, so packaged Electron never spawns an absent
bare `uv`. Updates use `uv tool upgrade kimi-cli --no-cache` only after Cortex
has resolved an executable from an explicit valid `UV_BIN`, PATH, or common
per-user/Homebrew location; if no executable exists, the update reruns the
official bootstrap instead.
Kimi's setup card starts `kimi login --json`, extracts the
`verification_url` and `user_code` from the CLI's JSONL output, opens the Kimi
device-authorization page, and polls Cortex's auth probe until the CLI account
is ready. A Kimi ACP session that initializes but returns no available models is
treated as signed out, because unauthenticated Kimi can create a session before
rejecting model selection or prompt work.
An ACP `402 Payment Required` model probe, or an empty model list with a valid
Kimi OAuth credential, is surfaced as a separate purchase-required state: the
setup card asks the user to purchase Kimi Code access and does not expose the
raw device-login transcript.
When Cortex switches Kimi models, ACP `session/set_model` updates the user's
global `~/.kimi/config.toml` default model. Cortex only calls that setter when
the chosen model differs from the session's current model.

## OpenBot AG-UI headless bridge

When an ordinary local-provider turn asks to create an HTML app, both new and
resumed session routes add a compact authoring instruction: LLM features must
use `window.cortexApp.llm.invoke`, must not request/store API keys or expose
provider/base-URL/model fields, and must show an install/open-in-Cortex state
when the bridge is absent. This applies uniformly to all seven local providers;
the install-time inspector independently blocks direct model credentials or
known LLM endpoints when the bridge call is absent.
That instruction also keeps local artifact creation separate from web hosting:
the provider must write the miniapp inside the current session project and must
not invoke Sites, another hosting connector, or a web-publishing workflow unless
the user explicitly asks to publish or host it on the web. Local preview,
**Install as app**, native packaging and Cortex Store publication remain four
distinct actions.
It identifies `window.cortexApp.storage` as the only Cortex-owned portable app
state: use it only when state must survive hosted/native runtime changes, never
for credentials. Browser localStorage/IndexedDB remain allowed runtime-local
state and must not be described as portable.
It also teaches hosted multi-window before suggesting a native runtime:
`window.cortexApp.windows.open({name,path,title,width,height})` opens only a
captured same-app HTML page, while `list/focus/close` manage its bounded
lifecycle. Authors use an exact `cortex-miniapp.json` with mandatory
`schemaVersion: 1`, `entry` and `include` only when needed to capture an otherwise
unreferenced page. Multiple hosted windows alone are not Electron/Tauri evidence;
scheduled or after-close background work, SQLite, Node/Rust/native binaries and
similar capabilities remain native-expansion signals.
For one lifecycle-bound hosted task, the author may instead call
`window.cortexApp.background.start({path})` and expose explicit status/stop UI.
The captured hidden page has portable storage but no LLM/windows/native bridge,
and Cortex stops it with the final visible app window. The provider must not
describe this as scheduled work, launch-at-login, persistence after app close or
an operating-system daemon.
When the user explicitly requests Electron, the authoring instruction keeps the
same HTML anchor/app/chat and may create an exact `cortex-electron-v1` source
profile with `bun.lock`, exact Electron 45.x.y and a relative app-owned main.
The provider must not install dependencies, build, run or claim native readiness;
Cortex first presents the deterministic source preflight and a later native
trust gate. Tauri remains detection-only in this slice.
The same instruction tells the provider that Cortex can install its completed
local HTML entry file as an independently launchable desktop app. The provider
points the user to the artifact's **Install as app** action, but never claims an
install or update completed before the user explicitly invokes it and the host
confirms it.
Fresh-provider install actions use the canonical `session_identified` slug and
session ID until the session URL is adopted. This applies to Antigravity and
Grok as well as Claude/Codex/Meta and does not depend on voice support; server
provenance remains authoritative.
The same conditional instruction tells app authors to request level 2 through
`window.cortexApp.permissions.request(2)` and send native notifications through
`window.cortexApp.notifications.show`; direct Web Notification and `alert()`
fallbacks are forbidden because artifact Chromium permissions are denied.
Codex installed-app and icon inference rereads the strict native model catalog
before selecting a run model. A saved model absent from the current ChatGPT
account is replaced by the live catalog's active supported model, with reasoning
clamped to that model; ChatGPT Web models remain excluded.
Claude installed-app and icon inference deliberately selects the live `sonnet`
catalog entry (Sonnet 5.5), independent of the chat's saved Claude model, and
fails explicitly if that entry is unavailable.
Grok app inference resolves the saved model against its live catalog and falls
back to the catalog's active model when the saved value is stale.

Manifest apps and installed HTML miniapps share one AG-UI inference gate in
`lib/appstore/ag-ui/` (App API 1.4). It uses the Cortex default provider and
saved model/reasoning, with strict tool-disabled adapters for Claude, Codex,
Grok, Muse and Antigravity. Local and Kimi fail explicitly for inner app
inference; all seven still consume app MCPs in ordinary Cortex turns. Miniapps
do not store or expose a second provider selector; legacy `llmProvider` state is
ignored. Antigravity uses sandboxed ACP with `mcpServers: []`, rejects every
permission request, disables default customizations, selects a live account
model, and places both its Gemini root and app-data directory under an
owner-only temporary directory that is removed after the one-shot call.
Because the provider/project context belongs to Cortex rather than the HTML,
every successful miniapp run is normalized into a Cortex-owned read-only
conversation beneath `<source Project>/llmInvoke`. The one-shot provider adapter
remains ephemeral and does not write a fake provider-native transcript. Cortex
projects these `appconv:` sessions into the selected provider's project list;
app/provider/AG-UI-thread identity controls append versus new conversation. A
host-owned backlink opens the newest runtime conversation—not the source session
that authored the HTML. The artifact never receives the provider slug, session
ID or project path, and an app receives no backlink before its first successful
bridge run.
`lib/engines/installed-app-services.ts` adds automatic managed-service
readiness to `getEngine().runTurn` without altering transcript events or
provider-native lifecycle methods. Its wait is interruptible by Stop.
Before provider MCP configuration is assembled, installed MCP apps with host
permissions receive an app-scoped host socket/token in their spawn environment.
API 1.9 uses that path for `browser:background`; every provider sees the same
app MCP contract while Electron retains browser/session ownership. Apps with no
host permissions keep the previous minimal environment.
This shared app transport does not replace the OpenBot-specific route below.

OpenBot is an external consumer of `Engine`, not a provider or conversation
source. Its authenticated `/api/openbot/ag-ui` request uses `getEngine()` with
the current Cortex default, starts one ephemeral provider turn in the dedicated
OpenBot cwd, and streams only the OpenBot AG-UI lifecycle/text/frontend-tool
subset. OpenBot owns and resends conversation history; the provider transcript
remains provider-owned execution readback but is not the external thread's
source of truth.

The bridge sets `permissionMode: default`, supplies no approval callback, and
disables provider-native browser access. Client tool schemas describe only
actions the OpenBot surface may execute after the current run; they never mint a
Cortex MCP, filesystem, credential, browser, approval, or native capability.
HTTP abort cancels the ephemeral provider invocation without claiming a durable
session Stop. Provider-specific errors are reduced to stable public AG-UI codes.

## Comp AI CRM capability and inference bridges

An installed Comp AI CRM adds one fresh `crm` MCP capability to each typed
turn. The capability is bound to session, turn, and loopback origin; Cortex
revokes it on all terminal paths and rejects it after the bounded crash expiry.
Read calls forward to CRM after runtime readiness. Write calls first enter the
normal approval registry as `source: provider-mcp`, so Default, Plan, Approve
all, and Full retain their existing meanings. The sidecar cannot purge data and
does not expose delete, bulk, auth, settings, enrichment, mailbox/calendar
administration, custom-field schema, or agent-builder operations.

Claude receives its MCP in the turn config. Codex and Local use isolated
app-server config. Antigravity and Grok install one temporary entry and restore
the exact prior configuration in `finally`; those two file mutations are
serialized so concurrent turns cannot snapshot or restore each other's
temporary entry. Kimi receives it only in the ACP session. The durable realtime
executor uses the same typed capability; no CRM tool or token is given to the
speech relay.

CRM's own Eve agent is a consumer, not a seventh provider. Its AI SDK
OpenAI-compatible model points back to a private Cortex endpoint. The shared
headless adapter starts a new isolated Claude, Codex, or Grok one-shot process
for every request with a private temporary cwd, no persisted session, and no
shell/browser/web-search/MCP/provider tools. The encoded model id pins the
provider, live model, reasoning, and context window chosen on the Cortex Store
card and is authenticated with the private bridge secret. Changing that
selection invalidates its readiness until the Store or setup MCP completes a
live synthetic probe. AI Trader continues to use the same underlying strict
adapters through its existing contract and verifier.

## AI Trader capability injection

When AI Trader is installed, all seven local engines attach
`scripts/ai-trader-mcp/server.mjs` only when the current visible user message
names `dopamine-trading`, `dopamine-hyperliquid` or AI Trader.
`lib/trading-skill-activation.ts` strips hidden runtime memory before making
that decision. Claude supplies a per-spawn plugin override while preserving
approval hooks; Codex/Meta/Local supply per-client overrides that participate
in the app-server spawn identity. Returning to an ordinary turn disables the
plugin again, including resumed sessions and every permission mode.
Antigravity/Grok remove a stale app-owned AI Trader entry while holding their
host-wide configuration lock, then restore the exact original file; Kimi uses
per-session injection. The plugin safety migration runs at app startup and
again before named activation; unsafe or unrepairable cache entries stay disabled.
Codex auxiliary clients and Claude compaction default to trading-disabled.
The passive Dopamine launcher never opens or restarts Desktop on initialization,
discovery or health calls. Explicit chart work owns Desktop recovery.

Its server instructions make the product
capability explicit: inspect native status first, resolve/configure the user's
coin list, capture charts, let the current Cortex model analyze those images,
and trust only native/exchange readback. All seven local engines attach this MCP
only when the current visible user message names `dopamine-trading`,
`dopamine-hyperliquid`, or `AI Trader` (including slash/dollar invocation).
Hidden browser/runtime context and previous turns cannot activate it.
Claude's single CLI-scoped settings override disables the owned Dopamine plugin
for unrelated turns and preserves approval hooks. Codex, Meta's Codex harness
and Local's Codex harness disable that plugin with a per-spawn runtime override;
Codex `-c` keys use the raw plugin id, not TOML-quoted key segments. These config
and environment changes participate in the existing app-server spawn identity,
so activation cannot leak through a pooled client. Named Claude/Codex-harness
requests receive the active product's `DOPAMINE_HYPERLIQUID_ROOT`. Claude's
plugin `.mcp.json` explicitly forwards that variable to its stdio child; relying
on the parent's environment alone can leave the child on the default Cortex
path when W3I owns the installed runtime.
Antigravity and Grok remove old app-owned `ai_trader` entries from their temporary
turn configuration when no capability is requested, including otherwise plain
turns, and restore the original bytes and mode afterwards. They serialize
configuration use within the host process; Grok's queue is shared across Next
route bundles. Kimi receives only the current turn's gated ACP server list.
This applies to new/resumed turns and Default/Plan/Full modes. The tool path
does not load the
runtime's legacy AI-provider clients or require their API key.

Coin configuration with `openCharts: true`, including the restored options
page's `Open charts` button, stores the selection in native product state without
creating legacy web tabs. Electron instead reuses the Dopamine-managed
TradingView MCP: it calls `tv_health_check`, uses the shared locked Desktop
recovery path when required, and assigns up to eight validated pairs to a
TradingView pane layout. It briefly polls `pane_list`; if TradingView retains
fewer panes, selected pairs take priority over optional BTC context. The client
keeps the available panes, then uses the MCP's corrected `layout_list`,
`tab_new`, and `chart_set_symbol` tools to open every remaining pair in a
separate Desktop tab. Only a tab-creation failure leaves an omitted pair and a
warning. This chart-control path starts neither the supervised
trading service nor an order workflow. A specific missing-Desktop result adds
an explicit installer button that reuses Dopamine's fixed official download;
other MCP errors do not expose that action. The session `capture_charts` tool uses
the same MCP client to capture each requested Desktop chart as a bounded JPEG,
deletes the MCP-generated source image, and restores the available pane view.

Real orders use `prepare_trade` followed by `execute_prepared_trade`. Preparing
has no exchange side effect; Electron main, rather than the MCP child, owns the
short-lived hashed token and deterministic risk plan. Execution requires that
one-use token plus the exact acknowledgement and is allowed only when the
current user message explicitly authorizes trading. An ambiguous submission
consumes the token and returns best-effort readback rather than allowing a blind
retry. The old direct `ai-trader-execute-trades` bridge action is disabled.

The retained `/ai-trader` dashboard has a separate inference path under
`lib/ai-trader-inference/`; it does not call an `Engine`, create a session, or
inherit normal-session MCP/skills/rules. Readiness probes install/auth state and
strict provider-reported model catalogs without generating a response. Claude,
Codex, and Grok then use version-pinned, isolated one-shot adapters with fixed
system instructions, exact output schemas, tools/MCP/memory/session persistence
disabled, bounded output/temp files, and process-group cancellation. Any tool
event, malformed/duplicate result, timeout, quota failure, stale snapshot, or
catalog mismatch becomes HOLD without a repair call. Provider child
environments exclude every Cortex native bridge token.

App Store Open currently restores the reviewed runtime options page to preserve
the established AI Trader UI. Its Trade Setting page has an authoritative source
selector plus raw OHLCV inclusion/source controls mounted near the visible
TradingView URL settings. API-key mode leaves the reviewed GPT
key/access-token/model controls and client behavior intact. Cortex CLI mode
selects the authenticated provider, strict live model, reasoning, timeout, and
disclosure from the same central `aiTraderInference` settings used by the
retained dashboard. It delegates trade decisions, quality checks, token
selection, chart ranking, and history analysis to isolated Claude, Codex, or
Grok structured calls. The utility bridge guards the reviewed manager's late
`loadAgent()` path in CLI mode, so stale API-key mode tokens cannot replace the
Cortex CLI adapter after startup. When a newer installed CLI version is
authenticated and has a live catalog but is not pinned, the reviewed-UI legacy
route runs the same strict one-shot Test fixture before the first inference and
verifies that version for the current launch. Cortex CLI keeps `side` to the
reviewed buy/sell values and represents no-trade/HOLD only with
`shouldOpen=false`; confidence is preserved but cannot trigger an order without
`shouldOpen=true`. Only the inference adapter changes: the reviewed utility
engine retains `Start Trading`, Ask AI, global
cron, job processing, place/close/cancel/TP-SL actions, and every downstream
trading/risk rule. Provider/model discovery is allowed to use its full bounded
probe budget rather than failing at the former page-level timeout.
If a real inference returns 401 or rejects the stored authentication token,
that evidence overrides Codex's file-presence-style login status and the
provider remains `signed_out` until a strict test succeeds. The reviewed
settings page can start Cortex's existing Codex sign-in session (browser OAuth,
or a one-time code when it falls back to device code), and validate the refreshed login without changing any job,
scheduler, exchange, or order state.

The retained one-shot dashboard path is therefore not the default product
window, but its provider adapters and strict catalogs also back the restored
page's bounded CLI inference adapter.

Antigravity authentication and live models remain visible, but the current
`agy` CLI is a stable `unsupported` inference capability because it cannot
guarantee one-shot structured output with tools disabled. Local LLM is not in
the native dashboard allowlist. Normal provider sessions continue to use the
existing fallback catalog behavior; only AI Trader's strict catalog path fails
closed when a provider catalog is unavailable.

## Models and reasoning

`lib/agent-config.ts` contains fallback model metadata and normalization.
`lib/agent-models.ts` is the live catalog layer. Catalogs are cached, with a
shorter TTL for error/fallback results.
A live catalog or verified Fast probe past its 5-minute cache age keeps answering
for up to an hour while one refresh runs behind the read; failures and the strict
AI Trader catalog never do. Claude probes pass `--strict-mcp-config`, because
starting MCP servers takes longer than the rest of the probe and the model list
does not depend on them (`--bare` would skip the OAuth login), and close stdin,
because `claude -p` otherwise waits about 3 s for piped input. Codex base, strict
and Fast discovery share one in-flight `codex debug models`.
Claude model discovery skips transcript scanning when its configured model is
present and enabled in the CLI catalog. Otherwise `lib/claude-model-history.ts`
scans file metadata asynchronously, retains the newest 20 candidates, and reads
complete JSONL records backward in 64 KiB chunks until the latest real model is
found. It preserves synthetic/corrupt-file fallback and UTF-8 record boundaries;
memory follows the inspected record size rather than a whole-file split/reverse.
The existing catalog cache and in-flight coalescing remain in effect.
Automatic picker discovery waits for the target conversation's existing
auxiliary-readiness signal, leaving cached choices visible while history loads.
It runs once per provider visit; changing sessions inside that provider does
not launch another discovery. Empty setup, new drafts and history errors still
release discovery, and explicit model refresh/configuration paths stay direct.

Claude Code's `/config` still lists credits-only models (Fable) for a Pro
account. When `~/.claude.json` reports `oauthAccount.organizationType` of
`claude_pro`, the catalog keeps Fable disabled with
`upgradeUrl: https://claude.ai/upgrade` unless `hasExtraUsageEnabled` is true
and the cached `tengu_usage_overage_included_models` entitlement names the
Fable family. An entitled family remains selectable through every provider
alias; an absent, stale or disabled Extra Usage signal fails closed. Disabled options are
never normalized into a selection; the composer's `ModelPicker`
(`components/session-workspace/ModelPicker.tsx`) shows them with an info icon
and **Requires upgrade**, and clicking one opens the upgrade page in the
external browser instead of selecting it.

The selected model and reasoning value are saved per provider in
`settings.json`. A provider may return a model newer than the static fallback;
Claude and Codex settings intentionally preserve non-empty live values rather
than replacing them with a stale fallback.

Fast capability metadata is added only by
`getSelectableAgentModelCatalog`, which serves Cortex chat pickers and chat
turns. Base and strict catalog consumers keep their existing rows and latency,
so AI Trader, CRM, council, App Store inference and other headless work neither
probe nor inherit Fast. Claude requires a bounded successful session-only Fast
probe and a reviewed supported Opus row; Codex requires both an enabled
`fast_mode` feature and one unambiguous provider tier named Fast. Probe timeout,
old client, malformed output, unavailable account/policy, fallback catalog, or
unknown model fails closed by omitting the capability without discarding the
otherwise valid model catalog. Fast probe results use their own bounded cache
and in-flight coalescing and are cleared with catalog invalidation.

The app-wide `agentFastModeByProvider` preference is stored independently for
Claude and Codex. A saved On value survives temporary capability loss or an
unsupported model selection, but execution remains Standard until the final
model is eligible again. Other providers always normalize to Off.

Successful engine results carry the effective primary model. Claude prefers the
model observed in its streamed message-start payload; Local returns the model
selected after endpoint probing; Codex, Antigravity, and Grok use an observed
protocol value when available and otherwise the validated model passed to the
provider. The local session routes add this value to each real provider
invocation's `done` event. Synthetic `/goal` metadata replies remain model-free.

Provider transcript readers copy model identity onto normalized assistant
messages even when usage is absent. Claude reads assistant JSONL model fields,
Codex and Local follow rollout turn-context metadata, Antigravity follows model
steps, and Grok prefers per-assistant model IDs with its session model as a
fallback. The UI uses usage-model metadata only as a non-estimated compatibility
fallback and never rewrites a provider reply to add the disclosure.

Provider-reported context usage drives the composer's indicator where available;
model context windows and visible-transcript estimates are the compatibility
fallback. Estimated values are display guidance, not provider billing truth.

## Session side chat (read-only forks)

`SESSION_SIDE_CHAT` (`lib/session-side-chat/capabilities.ts`) is the total
per-provider record; Claude, Codex and Meta are on, the rest have no entry
point.

- **Claude** (`claude-runner.ts`): one long-lived process per side chat,
  `claude -p --resume <parent> --fork-session --no-session-persistence
  --input-format stream-json --output-format stream-json --verbose
  --include-partial-messages --tools Read,Grep,Glob --permission-mode default
  --strict-mcp-config --mcp-config '{"mcpServers":{}}' --settings <guard>`, with
  the composer's model/effort. Never `--dangerously-skip-permissions`, never
  Cortex MCP servers. The PreToolUse guard is an HTTP hook (`/api/session-side-chat/guard`, policy in `scripts/side-chat-guard/`), not a spawned script, so tool calls do not flash a Dock tile. It allows
  only Read/Grep/Glob with known input keys and paths that realpath inside
  the session folder (carried in the hook URL Cortex writes, not taken from
  hook input). A resumed fork cannot change its system prompt, so the side chat
  rules go in a `<system-reminder>` prefixed to every user message (not to a
  leading `/` command). Interrupt is a stream-json `control_request`. A crash,
  a poisoned history (empty text block API error) or a model change respawns
  the fork with a `<side_chat_history>` replay. A result for a non-whitelisted
  tool stops the side chat (`guard_breach`).
- **Codex / Meta** (`codex-runner.ts`, `openAppServerSideChatThread`):
  `thread/fork { ephemeral: true, excludeTurns: true, sandbox: "read-only",
  approvalPolicy: "never", developerInstructions }` on a spawned app-server kept
  open for the side chat, never the Remote Control daemon: a fork only reads the
  parent rollout, so it works while the daemon holds the thread, and an
  ephemeral fork on the daemon can be neither unloaded nor deleted
  (`thread/unsubscribe` keeps it loaded, `thread/delete` refuses unpersisted
  threads). Meta uses its isolated `CODEX_HOME` and proxy
  (`metaSideChatAppServerOptions`); Muse Code projections are refused. Turns are
  `turn/start` on the fork, interrupt is `turn/interrupt`, closing the client
  ends the ephemeral thread. The fork keeps the parent thread's model and
  effort. The read-only sandbox blocks writes and network but not reads outside
  the folder; the developer instructions keep the model to the session folder,
  which is weaker than Claude's guard.

Agents reach the same forks through the Cortex MCP `side_chat_*` tools
(`lib/session-side-chat/agent.ts`), so a typed turn or Jarvis voice (through
its delegated executor turn) can ask the side chat without a separate provider
path. The agent reuses a running fork, starts one with the composer's
model/effort when none runs, and is mirrored into the panel; the realtime relay
instructions name the side chat as a host capability so it delegates such
requests to `execute_task`.

Sessions Claude Desktop is observing are allowed: the fork only reads the same
transcript a CLI turn would and never writes to it.


The global mode is one of:

- **Default**: request approval for protected commands/files/tools.
- **Plan**: constrain the agent to planning/research until a plan is approved.
- **Full**: skip Cortex approval prompts and allow provider full-access mode.

Approval events flow from a provider runner to `lib/approval-registry.ts`, then
to the session NDJSON stream and `ChatView`. Decisions return through the
session approval route. `allow_always` persists an approval signature by
session in `approvals.json`.

`cortex_context.ask_user_question` reuses that same pending approval stream
with `kind: 'question'`, but it is not a capability grant: remembered approvals,
Approve all, and Full never answer it. The registered turn returns validated
option selections or `null` when dismissed or stopped; the MCP child receives
only a route-scoped loopback turn identity and does not accept one from model
arguments. Cortex requests a 600-second Codex MCP timeout to leave margin above
a five-minute user wait. The blocking loopback bridge uses native Node HTTP
rather than global fetch, so undici's default headers timeout cannot terminate
an otherwise healthy waiting question.

Codex can also ask through its built-in `request_user_input_async`, which
returns `{accepted:true}` at once and expects the answer as a later user
message. App-server reports it as an `agentMessage` item with
`delivery: 'async'` and structured `questions` (no deltas); the rollout records
the function call. `codexAsyncQuestionPresentation` and
`codexAsyncQuestionFromArguments` in `lib/session-transcripts/codex-parser.ts`
normalize both into an `AskUserQuestion` tool use marked `delivery: 'async'`, so
the live turn and a reread transcript show the same modal. Unlike a blocking
question, it opens while the turn runs, later work stays visible, and the answer
or the Dismiss button's skip is steered into the turn; a backdrop click or Escape
only hides the card (`components/chat/pendingQuestion.ts`; a
running turn's messages are read from the live tail store by
`useLiveTurnPendingQuestion`, not from the shell's `messages` prop). After
the turn ends the answer is the next ordinary message. A question without
choices stays plain text, and an async item never becomes the turn's reply.

Steering or Stop resolves stale pending approvals as denied. An approval must
never survive the turn it belongs to.

## Goals

`/goal` supports status, set, pause, resume, and clear aliases. The route-level
goal loop has two backends:

- native goal APIs for Codex and the Local Codex harness when available;
- Cortex `goals.json` plus `lib/goal-evaluator.ts` for providers without native
  goal state.

Claude's native CLI goal command is preserved. Cortex-managed automatic goals
are capped at 30 continuation turns per invocation and pause when the evaluator
cannot confirm completion within that cap.

## Usage-limit continuation

The two subscription-backed local providers have a shared recovery boundary.
Claude errors such as `You've hit your weekly limit` / `out of usage credits`
and Codex's `You've hit your usage limit ... try again at ...` are classified as
plan exhaustion, not generic upstream throttling. Cortex refreshes the same
authenticated live quota data used by Usage, takes the latest reset when more
than one exhausted window blocks work, emits a non-terminal `usage_limit`
stream event, parks the turn (the renderer and sidebar treat it as done while
the route keeps waiting; the badge checkbox stays wired to Stop, and a new user
message supersedes the wait), and retries up to three reset cycles. The wait UI exposes an enabled-by-default auto-continue
checkbox; clearing it interrupts the registered turn and cancels the pending
retry. Reopening the durable session reads the process-owned wait registry and
restores the same turn control while the wait is still live. Provider activity
before the failure switches the retry to a state-aware continuation prompt on the identified durable session; a failure
before any activity can safely retry the original prompt. No wait is scheduled
from local token estimates or from a clock string when a future instant cannot
be established.

## Steering and Stop

One product action uses three provider mechanisms:

- Codex: native app-server `turn/steer`.
- Grok: ACP `session/cancel`, then `session/prompt` on the same connection.
- Claude/Antigravity: safe interrupt then resume.

Local is unsupported. Stop always wins over steering, clears pending steering,
and prevents a replacement run. Steering text is preserved exactly and must not
receive hidden runtime-memory wrapping a second time.

## Web and desktop sources

### Claude.ai

`lib/claude.ts` extracts Claude Desktop/Chrome-derived auth through Python
helpers, calls Claude's private API, uploads/fetches files, and supports streamed
completion. Routes under `app/api/claude/` list, read, create, send, upload, and
proxy conversation files.

On macOS, cookie extraction reads Claude Desktop's `Claude Safe Storage`
Keychain item. Cortex stores the decrypted cookie map in an owner-only cache for
at most 30 days and never past the provider-owned `sessionKey` expiry (with a
small safety margin); an authentication rejection clears it earlier. A normal
app startup never opens Keychain: account discovery reuses the bounded cached
email, or uses an already-valid cookie cache to migrate that email. Explicit
Claude/Cortex Reflex refresh and actual Claude.ai operations may extract again
when both caches are unavailable or stale.

Auth is brittle by definition because the API and cookie format are private.
Failures should return `CLAUDE_LOGIN_REQUIRED` or the Claude Desktop setup path,
not a generic empty list.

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

### Gemini and Grok.com

These are remote sources surfaced through the shared floating side-chat selector
in the main chat stage; neither implements `Engine`, and the existing
`EngineKind` union does not change. The selector remembers one side-chat choice
per local provider, but Gemini/Grok.com auth and availability stay independent
of that provider selection. The side chats list and refresh provider history,
open existing threads, send text with canonical readback, and can hand a thread
to the full chat view; they intentionally expose no new-chat or Stop action.
Their composer uses the Cortex Browser session and is not gated by installation
or login state from the associated local Antigravity or Grok CLI.
`lib/web-conversation-bridge.ts` sends only fixed Gemini/Grok web-conversation
operations to an authenticated Electron action: normalized `list`/`read`/`send`
plus Grok-only `auth-status`, `warm`, and `reconnect` control calls. `electron/web-conversation-main.js`
uses the fixed `persist:cortex-internal-browser-native` session and hardcoded
first-party hosts. Gemini reads through `Session.fetch` with credentials
included. Grok reads through a fixed fetch expression in an isolated world on
a hidden `grok.com` transport page in that same session; signed-in packaged-runtime probes showed
that Grok's page request was authenticated while both `Session.fetch` and
cookie-enabled `net.request` omitted its top-level cookie context. The isolated
path accepts only the list, response-tree, batch-load, and existing-thread send
endpoints, caps request/response bodies,
and suppresses those private responses from browser diagnostic capture.

Gemini currently bootstraps its anti-CSRF/build/session values from `/app`, then
uses the `MaZiqc` list and `hNvQHb` read RPCs. Grok.com lists conversations,
fetches response-node IDs, and loads response bodies in batches of 50. The
Electron minimizes those provider shapes to IDs, titles, timestamps, roles,
visible text, and bounded unsupported-content flags before they cross the
loopback bridge. TypeScript adapters validate and convert that shape into
`WebConversationSummary` and `ChatMessage`; responses remain chronological,
duplicate list entries are removed, Grok response trees are reduced to one
explicitly active or most-recent root-to-leaf path, and unknown content produces a visible
warning even when it accompanies visible text. Imported user rows pass through
the shared browser-memory stripping boundary. Bootstrap values, cookies, and
unused signed asset metadata never enter
a route response, renderer prop, diagnostic log, or fixture.
Signed asset URLs embedded in provider text fields are reduced to a visible
omission marker while ordinary links remain intact. Grok-only card/search
markup is likewise replaced by a visible omission marker instead of being
shown as raw provider tags.

The Antigravity CLI sign-in card is a separate OAuth flow owned by `agy`; a
Google session in the Browser partition can authenticate Gemini web history but
does not make the CLI status route report `loggedIn: true`. Source-specific web
login actions are restricted to Gemini/Google or Grok hosts so a stale page from
one provider cannot be reused as the other provider's login target.
For Grok specifically, the renderer asks Electron for a cookie-presence
preflight before the first list/read request; `false` means the session is
definitively missing, while `true` or `null` continue into the ordinary read
path. That preflight returns only the boolean/null result and never exposes
cookie names, values, or expiry to Next or renderer state.

For sends, the public Next route accepts only a text `message` and delegates to
Electron. Gemini builds the text-only form from the authenticated `/app`
bootstrap and the newest canonical turn/choice IDs, then sends it directly with
`Session.fetch` to the allowlisted `StreamGenerate` private endpoint. No Gemini
page, tab, DOM input, or browser-request interception participates in sending. Grok posts
a fixed body to `/rest/app-chat/conversations/[id]/responses` in the isolated
same-origin page. Grok's list/read/send transport may create a background-only
partition-sharing page, but that helper is excluded from the visible Browser
tab list and can never become the active fallback page. Each source then rereads its canonical conversation, confirms
the new matching user turn and assistant reply, and returns only the minimized
normalized transcript. One send per source/conversation is allowed at a time.
Grok list/read requests also perform bounded readiness retries on 401/403
responses before surfacing an error. A definitive logged-out state becomes
`GROK_WEB_LOGIN_REQUIRED`; an authenticated but not-yet-ready transport becomes
`GROK_WEB_NOT_READY`; renderer-side silent retry hides the common warm-up race.

The two collection routes are GET-only; each conversation detail route supports
GET and a bounded text-only POST that returns one NDJSON `done` event containing
the canonical normalized conversation.
Authentication errors are source-specific; missing Electron returns
`WEB_HISTORY_DESKTOP_REQUIRED`, upstream throttling returns
`WEB_HISTORY_RATE_LIMITED`, transient provider failures return
`WEB_HISTORY_UPSTREAM_ERROR`, and unrecognized private-protocol shapes return
`WEB_HISTORY_PROTOCOL_CHANGED`. Grok's provider-side anti-bot rejection is
reported as `GROK_WEB_ANTIBOT`, distinct from an expired login, and its hidden
transport warm-up race is reported as `GROK_WEB_NOT_READY` instead of pushing a
signed-in user through the login copy. There is deliberately no web fallback or raw
cookie extraction. Declared and streamed bodies are capped at 32 MiB before
full allocation; list/transcript node limits fail with
`WEB_HISTORY_RESPONSE_TOO_LARGE` rather than returning a partial conversation.
Send messages are capped at 64 KiB. A timeout or unconfirmed canonical reread
returns a reconciliation gate because the provider may have accepted the turn
even when Cortex cannot prove completion. An exact new matching turn proves
acceptance; all other results remain gated for another explicit reread or the
user’s informed **Use draft**/**Mark sent** decision. This includes an unchanged
first reread because a timed-out provider turn may become visible later.

### Cowork / Claude Desktop

`lib/cowork.ts` scans Claude Desktop's local agent-mode session audits. Cowork
is read-only. On Windows, `lib/paths.ts` resolves the real MSIX LocalCache path
instead of trusting the `%APPDATA%\Claude` reparse point.

Cowork availability depends on Claude Desktop and its local auth/session data.

### Chat HUD provider scope (`CORTEX_CHAT_HUD`, behind a flag)

The chat HUD (plans/cortex-chat-hud) observes and sends to existing
cwd-backed local sessions only, across all seven canonical `EngineKind`
providers above (Claude, Codex, Meta Model API, Local, Antigravity, Grok, Kimi) — the same
local-session streaming protocol and provider adapters this document already
describes, unchanged. Claude.ai, ChatGPT/Codex web, Gemini, Grok.com, and
Cowork are explicitly out of scope for version 1: the HUD action is disabled
with an explanatory reason for an ineligible source rather than silently
degrading to a partial experience.

### Regular chat-popup provider scope

Popup composer controls read the canonical session settings and provider model
catalog; explicit edits use the same PATCH routes as the workspace. Model and
reasoning defaults remain provider-scoped, while permission/tool/Ponytail
choices remain session-scoped. Eligible Claude/Codex rows also expose the same
app-wide Fast preference and save/rollback behavior as the main workspace. Live
voice is disabled for this surface.
The metadata-only session read avoids parsing an entire transcript just to
populate these controls. Pending approval readback is bound to the currently
controllable provider/session turn, independent of broker replay retention.

The regular chat popup uses the same durable local-session protocol for all
seven canonical `EngineKind` providers. It accepts no new draft or web/Cowork
target, never changes provider/session settings by opening, and observes a
peer-owned turn through the shared bounded live-turn broker instead of sending a
second POST. Its shared composer sends text and uploaded attachment paths to
the ordinary existing-session route, so the server-side session-turn gate remains authoritative.
An idle popup continues bounded peer discovery; after a peer terminal or replay
gap it refreshes the durable transcript before returning to discovery (a gap
then follows from the latest live edge rather than retrying the oldest replay).
Discovery also reconciles a newly completed request that finished between
polls. Authentication and provider failures remain visible after transcript
readback. Goal iterations share one observer request until `turn_finished`;
replay and canonical history are reconciled at the request's user boundary.

## Web conversation archive/CLI handoff

`lib/conversation-project.ts` and `lib/web-conversation-project.ts` convert any
supported UI conversation source into a versioned
`cortex.conversation-project` directory. Claude.ai and ChatGPT retain the full
message graph and active-branch identifiers, normalize text/thinking/provider-
specific blocks, download referenced assets, hash successful files, record
failed assets, sanitize the raw provider response, and generate `CONTEXT.md`
plus a project-local `AGENTS.md`.

Gemini and Grok.com imports are intentionally degraded and desktop-only. They
archive the minimized Electron bridge payload, reconstruct a linear message
list, preserve provider warnings, and mark `rawConversation` and `messageGraph`
as `partial` plus `assets` as `unavailable` in `archive.completeness`. The
generated context and bootstrap prompt explicitly say that the archive is a
text-only excerpt so the continuation agent cannot mistake it for the provider's
full state. The import path emits phase-by-phase progress (fetch, prepare,
asset materialization, write, verify, finalize) to the renderer, but that
status is ephemeral UI/server-process state rather than part of the archived
project format.

The handoff is deliberately provider-neutral: after import the user can start a
Claude, Codex, Antigravity, Grok, or Kimi draft in the new cwd. The generated bootstrap
prompt tells that provider to inspect the archive; the original remote
conversation does not become a resumable local provider session and retains no
live synchronization with the imported project.

## Transcript rendering contract

Regardless of source, normalized UI messages use `ChatMessage`:

- `role` and visible `text`;
- optional images, thinking, tools, changes, usage, model, phase, and timestamp;
- ephemeral client IDs/steering flags only for optimistic UI state.

For local providers, persisted provider transcripts win after a turn. The
renderer may show optimistic/live rows during work but must reconcile them
without duplicating user messages, losing partial assistant output, or
reordering tool activity.

Session history is continuous in the renderer: all loaded messages are available
by scrolling, with no explicit older/newer page controls. Older provider or fork
archive data is fetched automatically near the top using the existing read
callback/cursor contract. New messages are never hidden behind a renderer page.
Sending from any reading position arms a one-shot return to the live tail, but
the renderer does not scroll the old transcript: it snaps only after the new
optimistic user row has mounted. A composer-collapse resize during the pending
append preserves the exact reading position rather than moving the old rows for
one frame. A real wheel, touch, pointer or keyboard scroll
cancels that pending follow, and ordinary pinned-tail behavior owns later reply
updates.
Worker page materialization preserves the identity of unchanged messages across
prepends and polls, so existing bubble memoization can reuse completed Markdown
and work detail. Changed envelopes/fragments/UI operations rebuild only their
affected messages; a replacement generation still replaces the active window.

For Codex tasks observed from another client, the same persisted-transcript
rule applies during the turn. `Conversation.activeTurn` is advisory provider
lifecycle state; it is not evidence that Cortex owns a controllable process.

Completed assistant turns show the final answer as primary content and collapse
work detail. The collapsed `Worked for ...` row is one compact line containing
duration and work counts only. Token/cost and model attribution appear after
the user expands it, alongside chronological tool/reasoning detail. Multiple
model values in one grouped turn remain chronological and de-duplicated. If a
provider adds new phases, model fields, or item types, update both its parser
and `ChatView` classification rules.

The read-only session export route operates on this normalized model rather than
copying raw provider files. It explicitly requests full history from the engine,
so Antigravity, Grok, and Kimi bypass their 240-message interactive UI windows
only for export; ordinary session reads keep those responsiveness caps.
Full-session and single-turn Markdown/JSON exports
preserve visible event chronology, redact common credentials and hidden runtime
wrappers, omit provider-private reasoning and embedded media bytes, and disclose
when a provider parser does not expose tool-result payloads. The source transcript
remains authoritative and unchanged; an active last turn remains an explicitly
partial assistant update rather than being relabeled as a final answer.

## App confirmation authority

App API 1.5 adds mandatory `approvals.request` desktop confirmation on the same
permission-scoped app host socket. A Cortex app's inner LLM never receives the
desktop listener token, and Full mode/remembered session permissions do not
answer a required app dialog. `ELECTRON_APP_APPROVAL_*` is removed by the shared
provider environment scrubber, and by app installer/service spawns. This adds
no provider union or LLM credential requirement. Fincept native chat/agents use
the existing App API 1.4 AG-UI inference capability; only its new confirmation
contract requires API 1.5.

## CLI-Anything harness projection

CLI-Anything does not add an `EngineKind` or conversation source. The server
prepends one Cortex-owned shim directory to its PATH during Node startup; every
subsequent local-provider child inherits the same reviewed entrypoint names.
Installed harness guides join the existing `cortex_context` on-demand guide
registry, so Claude, Codex, Meta, Local, Antigravity, Grok and Kimi use their
current system/rules/MCP path without provider-home skill installation. Web
sources and Cowork receive neither local executable nor guide projection.

Harness commands still run through each provider's ordinary shell/tool channel.
Default/Plan/Approve all/Full semantics, workspace sandboxing, approvals, Stop
and transcript rendering are unchanged; installing a harness never grants its
runtime commands approval. Cortex MCP exposes catalog/status reads only, and a
model cannot supply an installer command, URL, version, path or environment.

The turn-scoped `cortex` host MCP also exposes `folder_list`, `folder_create`,
`folder_rename`, `folder_remove`, and `session_move` for the seven local engines.
They share the main desktop sidebar's display store and do not change provider
cwd, transcripts or resume identity. `session_draft_open` accepts an exact folder
ID (instead of cwd) to seed a blank draft and retain its sidebar group when its
first turn is created. No provider work starts until the user sends a message.
The same MCP edits folder colors and categories (`project_tag_list`, `project_appearance_set`, `project_tag_create`, `project_tag_update`, `project_tag_delete`) through the shared project-tags store.
See the Core Cortex MCP contract in `INTERFACES.md` for receipts and failures.
The same MCP's `session_rename` accepts name-only current-chat requests. Those
are queued server-side (`lib/session-rename-queue.ts`) and applied by the
turn's own session POST route after the turn unregisters, whether or not a
Cortex window still reads the stream; an attached window only shows the title
early. Exact other-session requests keep their provider/slug/session identity
and immediate inactive-target policy.
For Cortex-owned local turns, both session POST routes start supplementary Git
capture only after provider execution is accepted. They finalize once at the
request boundary, after all `/goal` continuations and before lease/broker cleanup.
Stop and provider errors retain partial filesystem changes; a renderer disconnect
does not finish a provider turn. New-session captures use a draft identity and
adopt the provider's canonical session ID. Capture failure never blocks the turn.
Remote-control acknowledgements and external writers are not treated as local
provider completion.

### Prompt suggestions (Claude and Codex)

A predicted next user message for the composer
(`plans/prompt-suggestions/README.md`). Engines fill one slot per session in
`lib/prompt-suggestions.ts` (a process-wide registry; a newer turn replaces and
cancels the previous slot, a read consumes it). The composer asks once per
finished turn through `POST /api/prompt-suggestion`, because a suggestion can
arrive after the turn's `done` closed its stream. `promptSuggestionsEnabled`
(default true) gates both engines and the route.

- **Claude:** `runClaudeTurn` adds `--prompt-suggestions` and
  `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=1` (not for verifier `binPath`
  launches). The env var enables the feature in print mode and bypasses the
  CLI's `promptSuggestionUnusedStreak` back-off, which Cortex cannot reset. The
  CLI emits `{"type":"prompt_suggestion","suggestion"}` about 1.4 s after
  `result`, only once the conversation has two assistant messages, so a
  one-shot turn's process exits about a second later than without the flag. A
  one-shot turn settles the slot when the CLI exits; a held CLI
  (`CORTEX_CLAUDE_HELD_SESSIONS=1`) delivers it while idle through
  `ClaudeTurnProcess.idleEventListener`, with a 15 s cut-off.
- **Codex:** `thread/prediction/request` is declared but answers "not
  implemented" (checked through 0.171-alpha and `main`). Instead, the Codex chat
  turn (`lib/engines/codex.ts`, not GPT x Codex web) passes
  `runAppServerTurn({ promptSuggestion: true })`; on a completed, non-ephemeral
  turn `startCodexPromptSuggestion` (`lib/engines/codex-prompt-suggestion.ts`)
  sends experimental `thread/sample` (`effort: 'low'`, `disableMcp: true`) on
  the same client without delaying the turn result. A sample runs on an
  ephemeral fork with the thread's context and cache and writes nothing to the
  thread. "Source must be idle" is retried briefly; any other error (older
  Codex `-32601`, non-root thread, 30 s timeout, closed process) yields no
  suggestion. Cancelling the slot (user typed, sent or left) sends
  `thread/sample/cancel` with the sample's request id
  (`AppServerClient.requestWithId`). Meta and Local share the harness but are
  not opted in until verified.

### Codex inline visualization plugin

The optional curated `visualize` plugin emits standalone `visualize{…}` lines
referencing local HTML fragments. Cortex recognizes the convention only in
assistant Markdown, independently of provider. Its renderer reads the installed
kit from the canonical Codex home (`CODEX_HOME_DIR`), checks plugin integrity,
and uses a Cortex-owned fallback if the kit is unavailable or invalid. No OpenAI
kit assets are vendored.

Cortex registers fragments inside the user's home, the per-user temporary
directory, or `/tmp` (`lib/visualize/resolve.ts`). Codex's skill leaves the save
location to the model and a workspace-write sandbox often picks `/private/tmp`,
so `/tmp` is accepted for visualize only, and only for files the current user
owns because `/tmp` is world-writable; the general file-preview policy still
refuses it. For ordinary Codex turns (not Meta) where a visualize plugin is
installed, `lib/visualize/guidance.ts` appends a short developer-guidance
paragraph naming `<os.tmpdir()>/cortex-visualize/`. It rides the same
host-guidance channel as other guidance, so resumed turns pay its tokens through
`thread/inject_items`; `CORTEX_VISUALIZE_GUIDANCE=0` switches it off, and
fixtures that compare exact instructions set that. A rejected path shows
"Visualization unavailable: …" with the reason above the raw reference.
Codex emits the reference as an OpenAI content entity wrapped in private-use
markers (U+E200 `visualize` U+E202 `{json}` U+E201), not the bare form its skill
documents; `lib/visualize/parse.ts` accepts both. Before this, every real Codex
visualization showed as raw text whatever its path.

Brain Editor saves do not change provider selection or an in-flight turn. Exact
selected revisions now own their source evidence as well as profile Markdown;
retrieval uses revision-scoped bounded store reads and a content-keyed cache.
Cloning, renaming, avatar changes and rebuilding remain library operations. The
rebuild compiler receives an explicit bounded snapshot of selected saved sources
and creates a new Brain; it does not auto-select that result. Claude/Codex execution
support is unchanged.
