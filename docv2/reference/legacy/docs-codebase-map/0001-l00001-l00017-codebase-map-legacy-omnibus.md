# Codebase Map (legacy omnibus)

> Use [`../docv2/source/README.md`](../docv2/source/README.md) and generated
> per-code-file owner evidence for maintained routing.

- `lib/voice/context/startup-memory.ts`: bounded process-only, identity/revision
  scoped semantic orientation, source selection, structured-output validation,
  single-flight generation and lock/TTL eviction for voice prewarm/start.
- `lib/voice/context/startup-memory.test.ts`: source/coverage/revision/evidence
  validation and cold/warm orientation budget regression checks.
- `lib/voice/realtime-speech-gate.test.ts`: reordered host/WebRTC result delivery,
  interruption, delayed old task and consecutive-turn audio gate regressions.
- `scripts/analyze-voice-latency.mjs`: content-free local timing report with
  p50/p95, missing-tool coverage and explicit acoustic/proxy distinction.
- `scripts/analyze-voice-latency.test.mjs`: uncertainty, deduplication and
  provider/model/reasoning separation checks for latency reporting.

