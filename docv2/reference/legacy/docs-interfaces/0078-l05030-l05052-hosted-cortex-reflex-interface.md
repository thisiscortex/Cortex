### Hosted Cortex Reflex interface

The UI's manual webhook helper constructs an external request, not a Next route:

```text
POST https://www.thisiscortex.com/api/resume-webhook
x-webhook-secret: <bundled integration value>
content-type: application/json

{ session_id, event_id, email, provider, message }
```

The hosted service delivers a Socket.IO `session:resume` event to
`subscriber/index.js`. The subscriber validates provider enablement and session
identity, serializes work per session, and logs `resume_started`, `resume_done`,
or `resume_failed`. Codex and Local dispatch to
`POST /api/session/{slug}/{sessionId}?provider={provider}` with the
`x-cortex-notification-owner: remote-resume` header. Codex explicitly requests
`permissionMode: default`; Local retains its existing session policy. A
non-success HTTP response, NDJSON error or stream without `done` is a failure.
The header value is embedded in renderer code for the copy
helper and therefore is not a private per-user secret.

