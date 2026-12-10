## Response-style APIs

`GET /api/response-styles/settings` returns `{settings, styles, providers}`.
`PUT` accepts `{style: {appId, styleId} | null}` and requires the Cortex
loopback response-style intent header. Existing local sessions use
`GET|PUT /api/session/[slug]/[sessionId]/response-style?provider=<EngineKind>`;
the override is keyed by the canonical provider/home/session identity, so an
identical session ID under another provider or harness home cannot share it.
the PUT body is `{override: "inherit" | "normal" | "off" | {appId, styleId}}`
and validates the provider-owned session before persistence. Direct local
session messages `normal mode`, `stop adhd mode`, and `/i-have-adhd on`,
`/i-have-adhd off`, or `/i-have-adhd status` are exact response-style controls; embedded or quoted text is
ordinary user content.
`GET /api/skills` keeps native and app skills in `skills` and returns response-style
discovery separately in `responseStyles`, including app identity and provider support.
For a resumed Codex local session, the server sends current host guidance through
the native `thread/inject_items` developer-role channel before `turn/start`.
Failure to apply that item is terminal before model generation; it never becomes
user prompt text or a renderer-visible transcript row.
Every app-server turn (Codex, Local, Meta) whose prompt starts with Cortex's
hidden runtime-memory or surface-context block sends that block as a separate
user-role `thread/inject_items` item before `turn/start`, and `turn/start`
carries only the visible message. A rejected injection falls back to the inline
prompt; an unanswered one fails the turn.

