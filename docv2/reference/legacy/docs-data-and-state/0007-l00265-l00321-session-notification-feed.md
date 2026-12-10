## Session notification feed

`lib/session-completion-feed.ts` is a `globalThis`-backed process-memory ring
for Electron native task and attention notifications. It retains at most 128
ten-minute `{seq,kind,activation,label,emittedAt}` records plus a private
expiring dedup map. Activation is either a canonical durable identity or an
opaque first-turn draft id (separate from the Stop/steer turn id); it is not a
transcript/control authority. Up to 128 ten-minute draft-to-session aliases
support late notification activation, and dedup keys remain only for the same
ten-minute TTL so a feed-evicted edge cannot notify twice.
Session names and first-reply paragraphs remove control characters, collapse
whitespace, and are bounded. Prompt, question/options, command/cwd/reason,
approval body/id, tool input, turn id, and credentials never serialize. An
approval event may carry a random one-use action token; its approval-id mapping
lives only in the ten-minute server-memory feed and is consumed before the
decision is applied. The feed/action route is authenticated by a per-launch
Electron-to-Next token that is never exposed through preload. Electron `userData` persists the
permission onboarding schema/version/choice in
`task-notification-permission.json` and user delivery preferences in the
separate `task-notification-preferences.json`; neither stores event content or
an authoritative cached OS grant. Schema 2 of the permission file discards
schema-1 renderer-reported grants. Preferences schema 2 stores focused policy,
presentation style, per-kind toggles (`dot_message` added later and defaulting on when absent), `{id,volume}`, and at most one
`customSound:{fileId,displayName}`. Schema 1 migrates in place. A selected
custom MP3/WAV/M4A/OGG file is copied (maximum 2 MiB) into the owner-only
`notification-sounds/` directory under an opaque random id. The source path is
not retained or sent to the renderer; only its bounded basename is displayed.
A successful replacement removes the prior managed file, startup removes
managed strays, and explicit removal falls back to the bundled chime. A
restricted Electron protocol serves only the current opaque id. Missing custom
files fall back to the bundled chime.

Electron `userData` also holds `keep-awake-preferences.json`
(`{schemaVersion:1, enabled}`), written atomically with owner-only mode. A
missing, corrupt, or unknown-schema file means off. The power-save blocker
itself is process memory only and is released on quit.
Native permission is re-read on startup/focus, manual Settings refresh, and
before native delivery. The macOS compiled adapter lives in
ignored `native/notification-permission/build/` during development and signed
app resources in a package; it stores no permission state itself.
Windows installer shortcuts and packaged startup use the active profile's
`appId`. Registration owns only the app's per-user Start Menu link and HKCU
`Software/Classes/AppUserModelId/<appId>/DisplayName`; shortcut repair preserves
another executable's same-name link. On explicit Allow, the first-use WinRT
probe has fixed tag `cortexSetup`, group `permission`, suppressed popup, silent
audio, and a 15-second expiration, and is removed in `finally`. It contains no
session metadata. Registration never persists a grant or modifies OS blocking
settings. Later checks query WinRT afresh.

The shared approval registry holds an in-memory question prompt and its
validated indexed answers only until the user answers, dismisses, Stops, or the
turn is cleaned up. A passive owner-stream disconnect leaves it intact so a
background session can still notify and later reconcile; an aborted MCP caller
settles only its own pending question. That transient state never enters the
notification feed or Electron `userData`; a provider may retain its own MCP
tool/result transcript under its existing transcript policy.

