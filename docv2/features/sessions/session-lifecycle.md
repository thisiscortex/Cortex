# Local session lifecycle

Local sessions are provider-owned conversations associated with a cwd. Cortex
can create, continue, resume, read and delete only through the selected engine's
contract. A new session becomes durable when the provider reports and persists
its canonical id; draft UI identity alone is not enough.

New/resumed routes share approvals, context assembly, model/settings resolution,
Stop/steering, Git capture and NDJSON projection. Provider transcripts remain
the read/resume authority.

Owners: `app/api/session/new/route.ts`,
`app/api/session/[slug]/[sessionId]/route.ts`, `lib/engines/`,
`lib/controlled-turn-runner.ts`.

Verify: typecheck, provider-specific turn test, real disposable new + resume,
and transcript reread. See
[`../../architecture/turn-lifecycle.md`](../../architecture/turn-lifecycle.md).
