## Voice context and continued conversation qualification (2026-12-08)

Voice-active existing-session prewarm can prepare a bounded semantic orientation from
the same provider's visible completed conversation. A cold start keeps early task
orientation plus recent excerpts; a cached summary must match the transcript
revision. No provider history is rewritten. Summaries are process-only, exclude
encrypted chats and isolated phone calls, and do not establish current task state.
Exact older history still uses `read_session`; current files/live data use the
durable executor. Live summary injection remains disabled.

Ordinary voice playback preserves server result permits when WebRTC delegation
arrives later, allocates distinct user turns across interruptions, and prevents
an old executor-start event from muting a newer conversation. Interrupted
assistant suppression ends when the matching host result arrives, even if the
backend puts that result in the same assistant turn as its preamble. Keeping an
entire such turn muted can swallow the answer. Manual Deaf still wins. These changes require
the live overlapping-speech acceptance recorded in
`plans/voice-context-and-latency/VERIFICATION.md`; deterministic checks alone do
not qualify continuous audible replies or physical Windows behavior.

