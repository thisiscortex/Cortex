# Context usage and compression

The session context endpoint reports a bounded context-window status and whether
manual compression is available. Provider-reported token usage is labelled as
such; otherwise Cortex estimates from visible transcript and marks it estimated.

Claude uses native `/compact`; Codex/Local use app-server compaction; Grok/Kimi
use ACP compact; Antigravity explicitly reports unsupported. Meta behavior
depends on API versus Muse backend. Compression shares the provider/session
lease and cannot overlap an active turn.

Owners: provider engine context/compact methods,
`app/api/session/[slug]/[sessionId]/context/route.ts` and composer quota UI.

Verify: context-compaction/provider tests, active-turn refusal and real
provider readback; visible transcript size is not context truth.
