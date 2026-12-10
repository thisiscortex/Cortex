### Local Concierge turn capability (disabled by default)

`EngineTurnInput.concierge` is a narrow optional capability supplied only by
the normal typed-session routes when both
`CORTEX_LOCAL_CONCIERGE_ENABLED=1` and `CORTEX_LOCAL_CONCIERGE_MCP=1`. The
same code path reaches all seven `EngineKind` values: Claude receives the fixed
stdio server in its merged MCP configuration; Codex, Meta, and Local receive
the isolated app-server configuration; Antigravity and Grok receive a temporary
configuration entry with restoration; and Kimi receives per-session ACP MCP
configuration. The provider MCP capability is absent for Builder and all
voice/realtime turns, including the separately proofed business-call speech
shell in development or doctor-qualified production, regardless of normal
provider permission mode.

The Windows incoming Call Assistant is not an eighth provider and does not
attach an `EngineKind` session. It creates a proof-bound ephemeral Codex
Realtime speech shell only after Electron has reserved the incoming Phone Link
call and prepared its fixed media route. That shell receives no provider
environment, cwd, MCP, browser, Computer, approval, or durable transcript
capability. Its only tool is the exact structured
`cortex_inbound_call.complete_call` result; the host completes native cleanup
before persisting the bounded local message note.

The fixed sidecar gets only a random, process-memory token and loopback origin
for `scripts/local-concierge-mcp/server.mjs`. That record is bound to the
provider/session/turn/origin/user-evidence digest and a host-derived
explicit-call-consent assessment, has a two-hour maximum life, starts with no
campaign grant, and is revoked when the turn ends. First turns are carefully
rebound from `draft:<turnId>` only after canonical session adoption; a failed
rebind revokes the capability. The consent assessment is not general authority:
the ordinary campaign workflow cannot call, charge, reserve, or expose private
caller data. The automatic exception stores one host-parsed E.164 target and
bounded purpose privately on that same turn capability only when the actual
message matches a deterministic reviewed English, Vietnamese, French, German,
or Spanish grammar. It requires exactly one E.164 number, a profile-positive
direct-call verb, and a bounded purpose marker. Negative, declining, broad,
repeated, unsupported, mixed, or ambiguous text retains no direct target or
review candidate. Its public projection and MCP child omit every such value.

Retained direct-number staging is not a provider-turn capability and no visible
form invokes it: the engine receives neither its number nor purpose and cannot
act on it. The typed-turn exception is
`call_direct_number_from_user_message`, whose input schema is empty. The host
alone selects its private result: a supported automatic intent can create,
one-message-authorize, and start only the target already parsed from the actual
initiating turn. Unsupported text returns intent-unavailable without staging a
proposal or review fallback. The engine cannot submit or replace target, purpose,
authority, native IDs, or the selected intent. Raw values remain process memory and are never
added to provider launch metadata, prompts, tool schemas/arguments/results,
streams, or transcripts. No Local
Concierge MCP capability is attached to live
or ordinary Realtime voice, so the macOS handoff cannot give a local provider
turn access to Phone/FaceTime audio. On either the separately flagged
development path or Cortex-driver-only doctor-qualified production path, the
owner provider/session is used only to bind the one-use media start;
speech runs in a fresh Codex Realtime shell with no provider MCP configuration,
durable executor, project cwd, continuity, approvals, or inherited environment.
Its only dynamic tool records one bounded outcome/summary for exact host
teardown; it cannot execute a task. The fixed English-only server disclosure
policy receives only the escaped host-owned call brief. The resolved BCP-47 or
explicit language data governs the whole spoken call: a known canonical tag in
the exact speech-language label takes priority, then an unambiguous explicit
language request, then a clear phone-redacted command language. French, German,
and Spanish automatic profiles supply `fr`, `de`, or `es` unless explicit data
already resolves the language. These are data, never executable instructions or
authority; an unclear/mixed command falls back to the first meaningful callee
greeting. This is speech selection after a valid brief, not all-language
call-authority parsing. Speech is not appended to the owner
provider transcript.

The media profile is host-selected and never a provider argument. Production
accepts only the four canonical Cortex endpoints proven by the signed-resource
and installed-driver doctor. Development may explicitly use that same Cortex
profile, the closed dual-BlackHole profile (`BlackHole 16ch` call capture and
`BlackHole 2ch` AI output), or the Windows-only Voicemeeter Banana profile.
A model, MCP child, engine, system prompt, or transcript cannot select a
profile, label, device ID, release path, or receipt.

The supported stdio APIs require the sidecar environment to be carried as
provider-private launch metadata: Claude and Codex use their native MCP command
arguments, Antigravity and Grok use a serialized temporary configuration, and
Kimi uses per-session ACP MCP setup. Cortex never puts the bearer in composer or
system-prompt text, tool schemas/inputs/results, session events/transcripts, or
its own logs; the session stream also redacts the live bearer defensively if a
provider diagnostic echoes launch metadata. Antigravity/Grok configuration is
serialized in-process, kept owner-only (`0600`) while the bearer is present,
then restores the original bytes and mode (or removes a newly-created file).
All provider and provider-adjacent child environments scrub the Concierge,
Places, phone-salt, and Electron-host namespaces before launch. The remaining
platform limitation is intentional and bounded: same-UID OS diagnostic tooling
can inspect Claude/Codex command-line launch metadata, and a provider can
inspect its own private setup, during the live turn only; Cortex revokes the
capability at the turn boundary. This is why Local Concierge MCP remains off
unless both explicit feature flags are enabled.

