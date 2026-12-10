### External-client live following

When an open Codex task records a fresh unmatched `task_started`, the renderer
polls its rollout-backed session GET once per second. The response `ETag`
covers the rollout revision, effective page, lifecycle state, and session
settings, so unchanged reads return `304` without serializing the latest page.
Polling does not overlap, pauses during a Cortex-owned send, is generation-
guarded across task switches, and refreshes when the window regains focus.

The active marker has a 24-hour freshness lease evaluated on every read. This
prevents old rollouts left without a terminal event after a crash from
permanently disabling the composer while remaining conservative for long
external work.

The provider-owned rollout is the synchronization boundary. Cortex does not
attach to undocumented desktop/IDE IPC or inherit control of the other
client's process. Provider activity therefore remains separate from Cortex's
`responding`/turn-control registry: external work keeps its chronological rows
expanded and disables concurrent send, but exposes neither Stop nor steering.
The continue route repeats the persisted-active check before and at stream
startup; a race is rejected with `codex_external_turn_active`, and the renderer
rolls back its optimistic prompt while preserving the draft.

A Cortex-owned turn reopened after its original renderer stream was abandoned
is a third state, not external work. Runtime readback restores the exact
Stop/steer owner while the selected Codex/Meta view polls the persisted worker
page once per second. The renderer keeps `responding=true` for ownership but
uses an explicit reattach identity to permit that one reader. Ordinary attached
NDJSON turns still exclude worker polling, and Meta follows the same isolated
Codex-harness rule. Local is not yet qualified for this mounted reattach path.

