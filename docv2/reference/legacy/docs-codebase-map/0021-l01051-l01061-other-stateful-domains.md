### Other stateful domains

| Area | Files |
|---|---|
| Git review | Immutable capture/read/Undo in `lib/git-review.ts`; tool-derived non-Git fallback summaries in `lib/chat-change-summary.ts`; Git session route; server lifecycle hooks in both local session POST routes; UI/cache/history/diff, transient card dismissal and current-file preview routing under `components/git-review/`; live card handling in `components/session-workspace/hooks/useLocalTurnRenderer.ts`; `components/chat/{ChatShell,ActiveTurnTail}.tsx` keeps each nonzero card on its owning assistant turn and suppresses only zero-file rows; focused domain, mounted interaction/responsive and packaged regressions in `scripts/verify-git-review.ts`, `scripts/git-review/run-latest-turn-changes.mjs`, and `scripts/verify-git-review-packaged.mjs`; pre-sign artifact gate in `electron/git-review-packaged-contract.js` |
| Global settings/paths | `lib/settings.ts`, `lib/paths.ts` |
| Provider stores | `lib/antigravity-store.ts`, `lib/grok-store.ts` |
| Browser memory | `lib/browser-memory.ts`, Electron browser profile/state |

The persisted paths and ownership rules are documented in `DATA_AND_STATE.md`.

