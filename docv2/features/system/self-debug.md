# Self-debug and error repair

Self-debug records bounded request/stage metadata for supported features and can
run an independent read-only diagnosis. Incident snapshots are immutable and
target/TTL bound. Diagnosis does not inherit the failed turn's authority and
does not automatically retry a mutation with unknown outcome.

Owners: `lib/self-debug/`, error-fix APIs, error recovery components and feature
adapters across catalog/install/browser/MCP/voice operations.

Verify: `bun run verify:self-debug`, feature-specific route/native/renderer
regressions, system prompts, typecheck/build. Paid-provider and physical Windows
reproduction remain separate evidence.
