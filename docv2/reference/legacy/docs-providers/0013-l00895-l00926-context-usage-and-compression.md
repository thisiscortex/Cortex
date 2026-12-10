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

