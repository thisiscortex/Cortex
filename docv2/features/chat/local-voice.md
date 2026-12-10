# Local voice

Local voice records microphone audio, uses the managed local STT pipeline, runs
an ordinary provider turn and plays PCM TTS. Pocket is the only local TTS;
hosted TTS may be configured separately. Capture/response policy prevents one
daemon/model/download/prompt from multiplying across sessions.

Owners: `lib/voice/`, voice API routes, `electron/voice-main.js`,
`scripts/stt_daemon.py`, `scripts/tts_pocket.py`, voice setup/model components.

The 219 MB Pocket model is downloaded, never bundled; installer archives are
removed. Qwen3-TTS is not a fallback.

Verify: realtime/local voice, response policy, model gate, single-instance,
migration and TTS-idle verifiers, typecheck and a real microphone turn.
