## Completed orphan-source cleanup

- Removed `lib/assistant-turn-renderer.ts` (4,747 bytes): no static or textual caller,
  including its exported factory/types. Builder's old assistant process/routes
  are gone; current typed chat uses `useLocalTurnRenderer`.
- Removed `lib/local-llm-tools.ts` (1,380 bytes): no caller of `parseLocalTextToolCall` or
  its type. The live Local adapter owns `parseTextToolCall` and tool validation.

Removed source: **6,127 bytes / 170 lines**. No runtime speedup is claimed: these
modules were not imported, compiled or copied into the application. The completed
production build has 291 route trace manifests / 253,432 listed dependency edges;
none references either removed source, and neither exists in standalone. The
post-removal import scan has 1,998 files / 5,886 edges; its only zero-inbound
component/lib modules are three intentional test entrypoints.

Session rendering and Local agent baselines passed. The old Local adapter
verifier failed before deletion because its integration expected Windows-only
recovery on macOS, despite its own unit assertion requiring no macOS recovery.
The fixture now simulates Windows/macOS/Linux and restores `process.platform`
between cases. Production adapter behavior is unchanged. The corrected verifier,
Local agent, stream rendering, typecheck, mounted Electron work/chronology/layout
renderer (35,143.537042 ms), support/installer recovery and updater all passed
after deletion. Source deletions do not invalidate the proven build because
neither source was in its dependency graph; final asset copying is checked again.
Builder's broad verifier is not invoked: it creates temporary Git commits, which
would violate this task's no-commit instruction. No Builder runtime changed.

Raw test statuses/times: [`2026-10-03-verification.json`](2026-10-03-verification.json).
Test-suite elapsed times are verification evidence, not before/after application
throughput measurements; parallelism and incremental caches differ.

