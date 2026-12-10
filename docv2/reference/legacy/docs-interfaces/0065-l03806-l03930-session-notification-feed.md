### Session notification feed

`GET /api/session/notifications?after=<non-negative-integer>` is a read-only,
`Cache-Control: no-store` Next-to-Electron bridge. Omitting `after` establishes
a baseline (`events: []` plus `latestSeq`); a malformed, repeated, negative, or
unsafe cursor returns 400. A retained cursor response is:

```json
{"latestSeq":42,"reset":false,"events":[{"seq":42,"kind":"approval_required","activation":{"type":"durable","provider":"codex","slug":"…","sessionId":"…"},"label":"","emittedAt":0}]}
```

The process-memory feed retains at most 128 ten-minute records. A cursor older
than retention returns `reset: true` with no replay. The allowlisted kinds are
`task_completed`, `approval_required`, `question_required`, and
`dot_message`; a `dot_message` carries `{type:'dot', dotId}` as its activation
(never a session) and every other kind rejects that target; serialized
records contain only sequence, kind, bounded activation, sanitized session
name, bounded first reply paragraph, optional opaque one-use approval action,
and time—never prompt/question/options/command/cwd/approval body or id/tool
input/turn id/credential data. The POST routes publish one final success per whole task
and the shared event sink publishes valid attention edges. Native automation
and `X-Cortex-Notification-Owner: remote-resume|messenger|product` callers are
excluded from both publication paths. The header only suppresses alerts; it
does not authorize execution. `GET /api/session/notifications?resolveDraft=<UUID>`
returns a bounded adopted activation or null, with no control authority.
The feed and its action endpoint require the per-launch
`ELECTRON_TASK_NOTIFICATION_TOKEN` outside isolated verifier contexts.
`POST /api/session/notifications` consumes one opaque action token and can only
resolve its exact still-pending non-question approval as `allow` once.
`task-notifications:*` IPC exposes native status/request/not-now/fixed settings
recovery, focused-attention reporting, preference read/write, a fixed-filter
custom-sound picker, in-app/sound delivery events, and activation through the
existing bounded target path. Preference mutation, picking, and in-app
activation and in-app Allow once accept only the exact live main top frame/origin. Renderer input
cannot create a notification or select its title/body/URL. Custom playback
receives an opaque id rather than a filesystem path.
On Windows, `requestPermission()` may initialize desktop notification identity
with a fixed silent, popup-suppressed probe only when the WinRT setting reports
`ERROR_NOT_FOUND`. It removes that probe and reads the OS setting; it cannot
override application/user/manifest/policy denial. Passive `status()` never
initializes a toast, and unexpected native failures remain `unknown`.
`task-notifications:in-app` carries only `{kind,providerLabel,label,body,
activation,pendingKind,action?,emittedAt}`. `label` is the sanitized session
name, `body` is the bounded completion excerpt or fixed attention copy, and
`action` is an opaque one-use Allow once capability. The renderer escapes both
strings and cannot author native copy or approval ids. Preference `customSound` metadata is read-only to the renderer:
`setPreferences` ignores that input field and validates any `custom:<id>`
selection against main's current imported file.

For an existing Codex task whose fresh persisted lifecycle is already active,
the continue route rejects a concurrent resume with HTTP `409` and
`code: "codex_external_turn_active"`. A second persisted-state check runs at
stream startup and emits the same code in an NDJSON `error` if another client
won the preparation-time race. The renderer removes its optimistic prompt and
restores the composer draft for either form.

An existing Antigravity `import:*` session is history-only. Its provider runner
rejects continuation before auth or `agy` process launch; the NDJSON stream
terminates with `code: "antigravity_session_read_only"`. This server-side guard
applies even when a caller bypasses the renderer's disabled composer.

If the provider's own `thread/resume` synchronization still reports its exact
single-writer conflict after those guards, the stream emits a terminal NDJSON
`error` with `code: "codex_thread_writer_conflict"` and stable retry-later copy.
That conflict is not retried and, because `turn/start` never succeeded, Cortex
does not append a synthetic aborted turn to the provider rollout.
The composer shows every busy rejection (`codex_external_turn_active`,
`codex_thread_writer_conflict`, `external_session_active`,
`session_turn_in_progress`; see `isSessionBusyRejection`) as a neutral notice
with a *Send again* action over the restored draft, not as a red send error.

Other operations on the session resource:

| Operation | Contract |
|---|---|
| GET | `provider`; `filePath` returns only the provider transcript path. Codex additionally accepts `limit=1..500` and `before` and returns pagination plus estimated context tokens. Rollout-backed reads may add `activeTurn` and opaque `revision`. |
| PATCH | `{ settings: { permissionMode?, ponytailMode?, computerControl?, obsidian?, voiceNarration?, voiceMode?, voiceName?, voiceFilter?, voicePersona? } }` or the fields at top level. `permissionMode` is `default`, `plan`, `approve-all`, or `full`; `ponytailMode` is `off`, `lite`, `full`, or `ultra`; narration is `off`, `minimal`, `normal`, or `detailed`; mode is `auto`, `codex-realtime`, or `stt-tts`; name is a bounded voice name or `null`; filter is `off`, `cinematic`, or `voice-conversion`; personality is `cortex` or `jarvis`. An active realtime call receives permission and Ponytail changes in place for its next durable executor turn; transitions to or from Full permission return `realtimePermission.restartRequired`. Personality changes remain transactional. Enabling Computer first joins or starts shared CuaDriver provisioning and persists the session opt-in only after readiness; disabling updates only that session's stop sentinel and cannot stop another session. For a Muse subscription projection, a changed Computer value also retires the shared warm Muse host after persistence so the next turn can reload the session's construction-time MCP set; active leases drain before that host closes. Kimi rejects non-off Ponytail values. |
| DELETE | `provider` query; succeeds only when the selected engine implements deletion. |

Approval NDJSON events expose only normalized `kind`, title/body fields,
`source`, `scopeKey`, normalized `networkTarget`, and provider-supported
`availableDecisions`; raw credentials and transient provider metadata are not
forwarded. Approval POST accepts `allow`, `allow_always`, `deny`, or the UI-only
`approve_all`. The latter persists `approve-all` for the conversation and
resolves all pending requests as provider-facing `allow_always`; it is never
sent as a provider protocol value.

`GET /api/session/[slug]/[sessionId]/export` is a read-only local-provider
export boundary. It requires `provider`, accepts `format=markdown|json`, and
optionally selects one user-owned turn by zero-based `turn` or ISO
`turnTimestamp` (timestamp is preferred for paginated Codex history). It returns
an attachment built from the normalized conversation, not the raw transcript:
visible events remain chronological, common credentials and hidden runtime
wrappers are redacted, provider-private reasoning and embedded media bytes are
omitted, and active-turn exports are marked partial. Full-session export uses
the engine's explicit `{ full: true }` read contract, bypassing the 240-message
interactive windows used by Antigravity, Grok, and Kimi without changing their
ordinary session GET behavior. Export metadata reports the normalized source
message count. Invalid selectors are
`400`; a valid selector that does not resolve is `404`; the response is
`Cache-Control: no-store` and never changes provider or Cortex state.

`format=jsonl` is the exception to that normalization and ignores turn
selectors. It returns the provider's own JSONL transcript file verbatim
(`X-Cortex-Transcript-Kind: provider`), unredacted, when the engine resolves a
`.jsonl` session file of at most 25 MB — the per-file attachment cap of
`/api/session/new`. Otherwise it returns one `{role, text, timestamp}` object per
line from the full normalized read (`X-Cortex-Transcript-Kind: normalized`). It
backs **Continue conversation…** and is only ever handed to a local CLI session.

For an ordinary rollout-backed GET, `activeTurn: true` means a fresh persisted
`task_started` has not been settled by the corresponding lifecycle events. It
is read-only provider state and does not grant access to the interrupt,
approval, or steering registries. Cortex currently uses it for external Codex
observation only.

These GET responses send `Cache-Control: no-store` and a weak `ETag` derived
from the opaque rollout revision plus the effective page, active marker, and
session settings. A matching `If-None-Match` returns `304` with no body. The
validator includes the effective page, title, cwd, message count, lifecycle and
settings. Its rollout revision uses device, inode, size and high-resolution
timestamps, so atomic replacement and ordinary in-place rewrite invalidate the
prior ETag. The remaining conditional-read qualification is active-WAL cost and
the full latency matrix in the session-performance plan.

