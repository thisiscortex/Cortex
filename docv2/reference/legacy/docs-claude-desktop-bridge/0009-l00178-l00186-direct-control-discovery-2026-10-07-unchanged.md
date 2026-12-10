## Direct-control discovery (2026-10-07, unchanged)

The installed bundle contains private `LocalSessions.respondToToolPermission` and
`LocalSessions.stop` IPC. They are not an externally callable endpoint; observed
CLI children use Desktop-owned stdio, no TCP listener was found, and the
`CLAUDE_BROWSER_BRIDGE` socket only routes browser-open URLs. Do not spoof card
provenance, patch the signed app, enable debugging transports, or write to
Desktop-owned CLI stdin. The public hook, Agent SDK permission callback and
Remote Control remain the sanctioned routes.
