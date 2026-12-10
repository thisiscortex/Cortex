## Voice startup memory and overlapping turns

Run `bun test lib/voice/realtime-speech-gate.test.ts
lib/voice/context/startup-memory.test.ts lib/voice/realtime-event-stream.test.ts
lib/voice/result-playback-ready.test.ts lib/voice/realtime-turn-health.test.ts
lib/voice/realtime-input-device.test.ts` plus `bun run verify:jarvis-context`,
`verify:realtime-chat-ui`, `verify:voice-response-policy`, `verify:session-settings`,
`verify:steering`, `verify:system-prompts`, typecheck and build. Authenticated
`verify:codex-realtime-voice` and `verify:realtime-relay` are separate protocol
checks. Use `node scripts/analyze-voice-latency.mjs <absolute-voice-log>` for
content-free timing/missing-data reports. Do not interpret final transcript
receipt as the acoustic endpoint or output transcript as audible speech.
The report separates queue wait, host context preparation and provider time to
first actual tool. `byExecutor` groups native provider/model/reasoning values;
older unlabelled rows remain `unknown`, never assumed to match a new arm. Run
`node --test scripts/analyze-voice-latency.test.mjs` for missing-data and grouping
checks. Handoff elapsed time begins at admission, including transcript
correlation and queue waits.

Session-opening acceptance must include old compressed history larger than
64 MiB decoded, exact-session cwd inside a project group spanning multiple
folders, proved sidebar aliases, and invalid pair rejection without local setup.
Keep the source archive byte-identical and require scratch cleanup.
`bun run verify:voice-session-opening` covers that regression with an isolated
provider store and a >64 MiB synthetic archive; it performs no user-provider turn. Run the
Codex rollout cache/history, session metadata/path and voice context verifiers
when changing this shared reader or identity boundary.

Run `bun run verify:voice-unclipped-playback` for raw and DSP preservation of
leading speech through delegation, a mid-sentence result and subsequent native
chunks, plus retained manual Deaf/Undeaf and post-master PCM. The old standalone
speech-gate unit suite is compatibility coverage, not the active playback policy.

Run `bun run verify:voice-input-ownership` for real local WebRTC capture
replacement, reused-track, Mute-during-attach, failed-replacement and Stop cleanup.
It uses a virtual device catalog and local peer, and makes no provider acceptance
claim. For provider acceptance, delay HTTP result metadata while retaining the
real media path; verify the complete spoken answer and post-DSP PCM. Fault tests
must check exactly one recovery, retained Mute/Deaf, no cue echo, no partial work
replay, and 409 refusal while actual provider work remains active/queued.

Live acceptance must open a disposable conversation in the real app, ask related
questions through the microphone, start an actual provider tool and speak again
while it is running, then verify the later answer has unmuted playback and new
output energy as well as correct text. Repeat after Stop/reopen, corrections and
Deaf/Undeaf. Fixture/protocol passes do not substitute for that gate. Record
actual evidence and remaining blockers in
`plans/voice-context-and-latency/VERIFICATION.md`.

The supplementary `scripts/voice-tests/live-playback.ts` probe accepts
`CORTEX_VOICE_TEST_MODE=ordinary` or `overlap`. It uses real authenticated WebRTC
and the production playback/filter implementation, but its held host tool result
is a fixture. Overlap requires `followup.wav` asking “What is two plus two?”;
`repeat.wav` optionally exercises spoken result recall. Assert post-master Jarvis
PCM, not WebRTC energy alone: Chromium can report zero inbound energy while the
muted audio element feeds an audible DSP graph. Its legacy default mode injects
additional host speech and a duplicated result as a separate stress probe; do
not present that mode as ordinary production delivery or a substitute for the
real provider/API/microphone ladder.

