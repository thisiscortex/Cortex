## Shared `Engine` contract

Chat lock adds `getSessionArtifactPaths` as an optional canonical-artifact
enumerator beside `getSessionFilePath`/`getSessionExportFilePath`. It returns
only files/directories owned by that session and required for resume; global
provider indexes are never mutation targets. `withChatLock` is the outer engine
decorator: sealed reads return `423`, unlocked reads use the encrypted normalized
snapshot, and existing-session turns materialize/reseal through one exclusive
transaction. Claude includes its exact sidecar, Codex-family engines include the
rollout history chain/effective history, Antigravity includes its conversation
DB/brain, and Grok/Kimi include their exact session directories.

Provider-global stores may retain prompt/title/preview data. Cortex filters
locked identities before its own Codex thread-name/catalog, Antigravity catalog,
Grok search/catalog or future global-index readers cache/return those fields,
but v1 does not rewrite the vendor bytes. See `plans/chat-lock/` for the
seven-provider residual inventory and qualification limits.

`lib/engines/types.ts` defines:

- `EngineKind` and model/reasoning/permission types;
- structured live turn events (`message`, `thinking`, `tool`);
- approvals and steering targets;
- turn input and result shapes, including optional effective-model metadata;
- normalized assistant-message model attribution independent of usage; and
- optional native goal and transcript-file operations; and
- optional native context status/compression operations; and
- provider-owned resolution of a project slug to one unambiguous working
  directory for guarded permanent deletion and project-scoped new sessions.

`lib/engines/index.ts` selects an engine using the explicit request provider or
the saved default provider. New cross-provider behavior belongs in the shared
turn pipeline where possible. Provider-specific CLI flags, transcript schemas,
and auth detection stay in adapters/runners.

Voice turns are a shared route policy rather than an engine-specific transport
(`applyVoiceModelPolicy` in `lib/voice/routing.ts`). An unconfigured
`voiceExecutorModel` defaults to `balanced`: delegated work keeps the
chat-selected model and raises low reasoning to medium when supported. The only
other public value is `session`, which keeps the selected reasoning exactly.
Legacy or invalid `fast` values normalize to `balanced`. Providers without a
separate reasoning field retain their protocol behavior. ChatGPT Web models are
never kept or chosen as a voice executor; they fall back to a supported provider
model.

Realtime speech continuity is process-scoped but keyed by canonical product,
provider-home, provider, session and cwd identity, never by the fresh ephemeral
speech thread. Draft continuity moves to the canonical provider session on the
first proved adoption; an occupied/conflicting target is discarded rather than
merged. A finalized role-bearing user transcript is correlated with the relay
tool's spoken-turn sequence. It becomes the exact visible provider request;
the speech model's rewritten tool argument is hidden untrusted context only.
The executor recalls the same bounded long-term Memory block as typed routes,
and successful delegated turns schedule the same knowledge-graph and Memory
hooks. Business-call realtime receives none of these surfaces.

