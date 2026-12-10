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

