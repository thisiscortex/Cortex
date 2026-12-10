### Git, usage, and Knowledge Graph queries

| Endpoint | Important input |
|---|---|
| `GET /api/git/session/[slug]/[sessionId]` | `status=1` for availability, or `baselineId`, `file`, `diff=0/1`, `historyOffset`, `historyLimit` (maximum 100), and `historyFiles=1` for live or immutable review. Preserve the local session `provider` query to isolate provider/home history. Per-turn chat hydration pages with `diff=0&historyFiles=1` until it covers the oldest mounted message; current finalized rows include safe turn identity and file metadata but no diff text. Running, zero-file, legacy, ambiguous, or wrong-owner rows never become transcript cards, and the no-baseline working-tree response is never treated as a completed turn. |
| `POST /api/git/session/[slug]/[sessionId]` | Compatibility/manual start-only capture. Normal local turns are captured and finalized by the session POST routes. |
| `PATCH /api/git/session/[slug]/[sessionId]` | `{ action: "checkout", branch, create? }`. |
| `DELETE /api/git/session/[slug]/[sessionId]` | `baselineId` query; validate ownership and patch applicability, then reverse only the stored immutable turn patch. Legacy/running/already-undone/conflicting patches fail without partial mutation. |
| `GET /api/usage/summary` | `refresh=1`, `from`, `to`, `groupBy`. |
| `GET /api/usage/sessions` | `refresh=1`, `project`, `day`, `from`, `to`, `provider`. |
| `GET /api/usage/quota` | `refresh=1` refreshes provider quota only; optional `provider=codex\|claude\|antigravity` returns only that provider (unknown values return 400). Omission preserves the combined response. The route may use the last published usage snapshot for Codex fallback, but never starts/refreshes a transcript scan and never returns scan progress. |
| `GET /api/usage/quota/live` | Required `provider=codex\|claude`; missing/unsupported provider returns 400. Returns `{ provider, quota: { asOf, primary?, secondary?, additionalLimits? } \| null }` with `Cache-Control: no-store`. Auth/provider failures yield `quota: null`. Uses the shared provider TTL without a forced-refresh option, scan progress, transcript scan or local estimates. |
| `GET /api/knowledge-graph/search` | `q` entity/context query. |
| `GET /api/knowledge-graph/conversation-search` | `q` conversation-only query. |
| `GET /api/knowledge-graph/graph` | optional `focus` entity and bounded `limit`. |
| `POST /api/knowledge-graph/build` | `{ useLlm: boolean }`; returns 409 if another graph write holds the lock. |
| `POST /api/knowledge-graph/sync-conversation` | `{ providerKind, slug, sessionId }`. |
| `POST /api/knowledge-graph/bootstrap` | No body; one-time heuristic build guarded by settings and graph lock. |

Claude dashboard quota may additionally return `authState: "reauth_required" | "unavailable" | "not_applicable"` plus a fixed, secret-free `reason`. A failed live
read can retain the last successful windows with their original `asOf` and
`stale:true`; this is not fresh quota and is never used to select an automatic
limit reset. A valid successful null reading clears old snapshots. Provider
and transport failures do not authorize changing the CLI sign-in state.
The advisory `/api/claude-cli/status` boolean remains authoritative only for a
successful error-free response; unknown/malformed/failed probes preserve the
renderer gate and retry state. Real sends retain their fresh authentication check.

Usage quota responses keep the optional `primary`/`secondary` windows and add
`codex.additionalLimits`: entries contain `limitId`, optional `limitName`,
`timestamp` and optional `primary`/`secondary` windows. Each window carries
`usedPercent`, `windowMinutes`, and `resetsAt` (epoch seconds; zero if unknown).
Window positions do not imply durations. Live Codex buckets come from the
general `rate_limit` plus `additional_rate_limits`; local fallback reconciles
each ID independently. `antigravity.additionalLimits` uses the same bucket
shape for every model group reported by the native CLI `/usage` command;
`source:"live"`, `asOf` and `stale` describe that measured snapshot. Failed
reads retain measured groups with `stale:true`. Without a successful native
reading, `source:"local"` exposes tracked token windows without `limitTokens`
or subscription reset times;
clients must show remaining as unavailable, including when token counts are zero.
The CLI command must report `status:"SUCCESS"`, `num_turns:0`, no conversation
ID and structured `command.name:"usage"` data; model replies and malformed
percentages are never quota evidence. Summary responses expose `scanning` from
the first cold request through background revalidation/persistence completion;
quota responses do not own or project that state. The renderer polls summary
progress separately from 30-second, per-provider quota refreshes, so a slow or
failed provider cannot delay statistics, mutate scan state or refetch another
provider.

The composer's live-only endpoint reuses the same normalized windows (including
epoch-second resets) and process-wide live quota loaders as Usage and automatic
limit continuation. It never accepts credentials from the renderer. The composer
selects the model's bucket, retains last-known values only on transport failures,
and labels them as outdated; a successful `quota: null` clears those values.

