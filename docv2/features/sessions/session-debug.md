# Session debug view

Session Debug is a hidden diagnostic surface opened by the reviewed five-click
gesture. It exposes bounded provider traffic and Cortex routing evidence for the
current session so support can distinguish provider, transport and projection
failures. It is diagnostic only: it cannot approve, steer, resend or mutate a
provider session.

The server store is bounded and session-scoped. UI consumers subscribe through
the session debug context/controller; secret values, full credentials and
unbounded transcript payloads must never be retained or displayed.

Owners: `lib/session-debug/store.ts`, `app/api/session-debug/`,
`components/session-debug/`, provider/session event producers.

Verify: session-debug route/store bounds, redaction, session isolation and a
real provider turn showing expected traffic without changing the transcript.
