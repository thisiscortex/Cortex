# Steering and Stop

Steering adds user input to an active turn. Providers with native live input use
their protocol; others interrupt and continue under the controlled-turn runner.
Stop explicitly aborts provider work and pending approvals. A disconnected
client is not an implicit Stop.

Owners: `lib/turn-control-registry.ts`, `lib/controlled-turn-runner.ts`,
`lib/steering-api.ts`, provider runners, session routes and composer state.

Verify: `bun run verify:steering`, provider-specific interruption tests,
typecheck and a real mid-turn steer + Stop with transcript/process readback.
