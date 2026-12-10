## Voice latency and startup orientation additions

`POST /api/voice/realtime/prewarm` additionally accepts optional `slug` and
`sessionId`, plus `prepareContext: true` for voice-active semantic preparation.
With a validated provider-owned session and matching canonical cwd,
it schedules bounded background startup summarization; invalid or missing
optional identity does not read history. It returns the existing prewarm status,
never history or a summary. Generation is not awaited by prewarm/start.
Passive session viewing keeps ordinary CLI/model prewarm without starting a
semantic model call; the composer requests context preparation after Voice is
explicitly started and refreshes it after active voice work completes.

Ordinary realtime start seeds its operational/personality policy through
`initialItems` as well as the compatibility `prompt` field. Current validated
provider context follows prior speech continuity. Model-originated dynamic-tool
results are not appended a second time; host-only fresh-draft/HUD dispatches
retain explicit tagged result delivery.

The existing response-diagnostic schema additionally accepts optional bounded
`elapsedMs` (renderer-local monotonic receipt time), `outputMuted`,
`gateMuted`, `userDeaf`, `filterOwnsOutput`, `outputAudioEnergy` (cumulative WebRTC energy) and `playbackMs` (audio element
playback position). These fields contain no audio or transcript content. They
describe transport/playback state, not proof that a human heard the speaker.
Ordering remains by client sequence, not HTTP arrival; renderer/server clocks
must not be subtracted. Server handoff spans add `rDispatch` and `rTool` for
provider dispatch and the first actual executor tool event. Final transcript to
relay admission is logged separately with its proxy basis and missing data as
`-1`; it is not an acoustic endpoint measurement.

