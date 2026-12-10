# Realtime voice

Realtime voice uses speech-to-speech plus a durable local-provider executor for
actions. The speech layer receives a compact capability brief; actionable work
crosses the host relay and the executor resolves live tools/context. Browser
intent can pre-open a target but cannot decide authority or completion.

Owners: `lib/voice/codex-realtime-*`, `app/api/voice/realtime/`,
`lib/engines/codex-app-server.ts`, executor/context/relay modules.

Provider browser surfaces are disabled for routed executor work. Session leases,
Stop and process-tree termination remain fail-closed. Subagent rollout
continuation has a separate bounded context path.

Current calls retain complete playback state and can persist bounded text-only
voice history. Startup memory and recovery reopen the exact provider/session;
playback-ready receipts prevent clipped audio from counting as completion. See
[`voice-history.md`](voice-history.md).

The isolated packaged realtime-voice gate passes. Two new local browser probes
for input ownership and unclipped playback currently time out at initial WebRTC
readiness before their feature assertions. Until those probes reach their
assertions and a real microphone run passes, complete capture/playback ownership
remains unproven.

Verify: `bun run verify:codex-realtime-voice`, media/browser/context/executor
verifiers, typecheck and the manual matrix in the realtime plan.
