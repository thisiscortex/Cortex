# Session side chat

Side chat is a read-only fork panel beside a session. It uses sanitized context
and a guard process but must not write a provider transcript/rollout or resume
the source session.

Owners: `lib/session-side-chat/`, `scripts/side-chat-guard/`,
`app/api/session/[slug]/[sessionId]/side-chat/`,
`components/session-side-chat/`, session-side-chat store slice.

This is not the Internal Browser side panel and not a normal cross-provider
fork.

Verify: `bun run verify:session-side-chat`, selection-reply verifier, typecheck
and real disk proof that no provider transcript was written.
