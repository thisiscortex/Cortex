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

