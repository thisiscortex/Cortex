### Prompt and context layers

Turn construction keeps four concerns separate:

| Layer | Origin | Visibility/trust |
|---|---|---|
| Visible prompt | Composer message plus human-readable attachment paths | User-visible and persisted by the provider |
| Runtime memory | Selected browser elements/actions and other per-turn state | Hidden from transcript display; untrusted page/runtime data wrapped by `lib/browser-memory.ts`. App-server providers (Codex/Local/Meta) deliver it as a separate pre-turn user item so the provider's own app shows a clean user row; other providers receive it inline |
| System guidance | Stable Cortex capability/behavior instructions | Sent through the provider's native system/developer channel where supported |
| Tool configuration | Computer/Obsidian/OpenMontage/AI Trader/MCP and provider-plugin selection | Process/config injection, not prompt prose when a native tool channel exists |

Stable capability guidance uses progressive disclosure. The speech process
gets a capability summary without routing mechanics. The durable executor gets
only the active surface's safety core and name/description index. Detailed
`cortex-skills/<name>/SKILL.md` bodies are fetched on demand through the
allowlisted, read-only `cortex_context` MCP. Live browser, repository, account,
confirmation, and job state stays in the owning tool output or wrapped runtime
memory; it is never copied into the stable guide layer.

The callable tool inventory, not the repository, is the runtime source of truth
for an agent's own abilities. The `cortex` MCP's `capability_snapshot` reports
the exact current worker tool names and their capability groups without command,
environment, bearer, lease, or credential data. Its launcher is also a stable
stdio supervisor around a replaceable worker. A worker crash does not remove the
tool server from the provider: in-flight calls fail without replay, the worker
is restarted with bounded backoff, the cached MCP initialization handshake is
replayed, and later calls continue on the replacement generation. Exhausting
the restart budget closes the transport so the owning provider lifecycle can
fail visibly instead of silently running with a partial tool catalog.

Both `cortex` and `cortex_context` use the shared protocol-aware worker
supervisor. Codex-family held entries additionally track MCP transport health.
Any raw `mcpToolCall` failure whose cause is a closed transport poisons the
entry, whether the server is first-party core, a Cortex product/App MCP or a
provider-configured user MCP: it cannot be held or borrowed again and its whole
process tree is terminated, releasing its session lease. Claude performs the
equivalent check by correlating streamed `mcp__*` tool IDs with failed
`tool_result` blocks and refuses to hold that CLI process. The next turn creates
a fresh provider process and MCP catalog. Antigravity, Grok and Kimi already
create and close their provider process per turn. MCP startup status is cached
across the Codex client-initialize/turn-handler boundary; `cortex` and
`cortex_context` remain the two required readiness dependencies before model
work starts there.

Installed App Store apps contribute guides the same way they contribute tools:
a manifest declaring `surfaces.skills` is read by `lib/cortex-skills/registry.ts`
and its guides become readable by name, so an app's workflow is discoverable
without a per-product list in core. Three properties bound what that can cost.
A bundled guide always wins a name collision, so an app cannot shadow Cortex's
own instructions. An app whose manifest fails validation contributes nothing
rather than breaking the index every turn is built on. And every installed app
shares ONE line in the always-injected index and one in the spoken brief, both
byte-bounded — the guides are named, not described, and their bodies are read
on demand like any other. That last constraint is not cosmetic: the spoken
brief already runs at roughly 2484 of its 2560 bytes on Cortex's own guides,
so a line per app would spend a budget that does not exist.
The composer discovery route separately includes those app-contributed guide
names as `source: "app"`. That is presentation only: a click still sends the
ordinary leading slash turn, the turn boundary performs the existing bounded
inline/read-capability behavior, and no file is installed into a provider-owned
skill root.
The bundled Chrome DevTools MCP add-on has two explicit session targets. The
default `isolated` target contributes the upstream `chrome_devtools` server.
The `cortex` target suppresses that server and instead enables approval-gated
DevTools actions on the first-party `cortex` MCP for the visible signed-in
`WebContentsView`. It never exposes a raw Electron CDP endpoint. Lighthouse
remains isolated-Chrome-only; sensitive Cortex Browser evaluation, upload,
emulation, dialogs, traces, and heap capture use mandatory one-shot approval.
The `chrome_devtools` name remains reserved against manifest collisions.
On the Cortex surface, live browser actions use the separate `cortex` MCP. An
opaque realtime call handle is passed only to the active durable executor (or
native realtime process), which conditionally exposes audio-state actions. The
renderer applies ordered host events; the schema omits microphone unmute so a
model cannot cross the user's manual privacy boundary.
The Cortex surface's `cortex-app-development` entry is intentionally only a
router: after the user disambiguates customization into an App Store product,
the executor loads that guide. Product discovery uses the compact contract in
the guide; actual Cortex host implementation starts at `lib/appstore.ts` when
that source workspace is present. This preserves a single catalog/lifecycle
source of truth without asking a discovery-only user to locate the host repo,
and prevents generic framework or deployment claims from entering the eager
speech or executor context.

Never move page text or other untrusted runtime content into `systemPrompt`.
Never display the runtime-memory wrapper as if the user typed it. Steering text
is delivered exactly once and must not receive a second memory wrapper during an
interrupt/resume transition.

