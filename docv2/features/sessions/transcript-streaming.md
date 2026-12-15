# Transcript and live streaming

Provider events are projected to a common NDJSON stream and later reconstructed
from provider-owned transcripts. Text, thinking, tools, approvals, model usage,
subagents and terminal state retain ordering without making renderer memory the
durable source.

Owners: `components/chat/`,
`components/session-workspace/hooks/useLocalTurnRenderer.ts`,
`lib/session-event-sink.ts`, `lib/session-transcripts/`, session routes.

Hidden Cortex context is stripped from visible messages, titles and exports.
Tool-only turns still show progress; completed tool activity must not erase the
last final answer.

The folder indicator and open chat share the host activity snapshot. Starting
or ending a response invalidates any pending snapshot and refreshes immediately.
The chat can also observe provider-owned work via transcript lifecycle events.
For Muse writer recovery see [Meta Muse](../../providers/meta-muse.md).

When earlier history loads, `components/chat/history/HistoryLoadStatus.tsx`
uses a zero-height sticky slot inside the transcript. Showing or hiding the
indicator must leave the visible row and scroll height unchanged. Only the
Continue button receives pointer events. Verify by scrolling up during a live
turn and checking the same row before, during and after loading.

Verify: typecheck, session transcript parser/page/renderer verifiers,
`bun run verify:system-prompts` and a real streamed turn/transcript reread.

Current status: packaged parser/worker and most page/worker/zstd contracts pass.
The frozen parser fixture disagrees on project label (`workspaces/s05-a0` versus
`s05-a0`), and the shared renderer harness fails in sidebar-folder setup after
the Mini App project-bar update. Treat renderer aggregates as unqualified until
those fixture/code decisions are reconciled.
