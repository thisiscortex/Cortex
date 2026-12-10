# Bundled Jarvis Pocket voice clone

`jarvis-pocket.safetensors` is the reusable Pocket TTS clone state shipped
with Cortex. It was exported once from the selected reviewed Jarvis 3 sample.
Runtime use needs neither source audio nor a transcript.

- Format: Pocket TTS audio-prompt state (`.safetensors`)
- Package: `pocket-tts==2.1.0`
- Language/model: Pocket English clone-capable model
- SHA-256: `3df5a2355cb6fa1fda5408d9099000ea966b741730ee320f6e6aadd4d7df75e5`

Pocket is the only local voice (Qwen3-TTS was measured and rejected;
see `plans/shared-voice-and-runtime-store/README.md`). The voice gate or
installer validates that checksum, atomically copies the state to
`~/.cortex-ai-sessions-w3i/voice-tts/profiles/jarvis/pocket.safetensors`, and sets
the installed copy to owner-only permissions. The pinned clone-capable Pocket
model and tokenizer are a separate versioned GitHub Release asset, downloaded
and checksum-verified by the Cortex installer into its managed voice state. The
app retains only the small local model configuration. Normal speech runs
offline with no Hugging Face login or reference audio. See
`pocket-model/README.md` for model provenance, license, and release-build
verification.

Live voice uses a pitch-preserving 0.85× Web Audio tempo processor for this
profile, so the calm delivery is consistent with the approved preview without
turning Jarvis into a lower-pitched voice.

Do not add reference audio, transcripts, or user-generated clone states to this
directory. The release verifier checks the clone checksum and the packaged
asset path.
