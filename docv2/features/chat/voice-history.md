# Saved realtime voice history

Realtime voice can persist a bounded text-only conversation history per exact
provider/session and merge it with the normal visible timeline. Playback-ready
receipts prevent the UI from treating partial audio as completed output. A new
call receives a bounded startup-memory projection so conversation continuity
does not depend on replaying raw audio.

Stored history excludes PCM, device identifiers, secrets and internal relay
instructions. Provenance determines whether a row came from speech, durable
executor text or provider transcript; merge ordering must not duplicate or
relabel durable messages.

Owners: `lib/voice/history-{types,store,service,merge}.ts`, voice history route,
voice-history components, startup-memory and playback-ready modules.

Current evidence: history navigation/remount and exact session opening pass,
including ignored late responses, lock revocation and archives larger than
64 MiB. These passes do not substitute for the currently blocked local WebRTC
playback probes or a real microphone acceptance run.

Verify: voice history/merge/startup-memory/playback tests, exact-session access,
restart continuity and a real microphone → playback → reopened-session flow.
