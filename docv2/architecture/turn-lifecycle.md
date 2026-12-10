# Local turn lifecycle

This is the ordinary typed-session path. Voice, messengers, Council,
delegation, error repair and App-owned agents are separate callers.

## New turn

1. `POST /api/session/new` validates provider, cwd, attachments and settings.
2. Folder-access and provider-auth gates run before provider work.
3. The route resolves model/reasoning, permission mode and feature opt-ins.
4. Stable system guidance and per-turn hidden context are assembled.
5. Approval, active-turn, event-sink, Git capture and notification owners are
   registered against a draft turn identity.
6. Turn-scoped capabilities are minted.
7. `Engine.runTurn` starts the provider and reports identified/resumable ids.
8. Draft settings/capabilities are rebound only after canonical identity proof.
9. Terminal cleanup revokes capabilities, resolves approvals, finalizes Git and
   publishes completion/readback.

## Resumed turn

`POST /api/session/[slug]/[sessionId]` first resolves the exact provider/home
identity and session cwd. It repeats current setting/context resolution rather
than trusting the first turn. A provider/session lease prevents overlapping
Cortex-owned mutations.

## Streaming

Both routes return NDJSON. The event sink projects provider deltas, messages,
thinking, tools, approvals, model attribution, session identity and terminal
state. The provider transcript remains persistence authority; renderer state is
a live projection.

## Stop and steering

The controlled-turn runner mediates queued steering and Stop. Native steering
is used only when a provider exposes it. Other engines interrupt and resume
under the documented provider semantics. Passive client disconnect is not the
same as explicit Stop.

## Sources

- `app/api/session/new/route.ts`
- `app/api/session/[slug]/[sessionId]/route.ts`
- `lib/controlled-turn-runner.ts`
- `lib/turn-control-registry.ts`
- `lib/session-event-sink.ts`
- `lib/approval-registry.ts`
- `lib/engines/types.ts`
