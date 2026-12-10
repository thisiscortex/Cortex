### Hosted account registration

The renderer's startup `/api/track` call resolves Claude/Codex emails locally
for the Cortex Reflex UI. `lib/subscriber-manager.ts` then best-effort registers
successful email/provider pairs with the hosted shop endpoint even when the
subscriber toggle is off. This is an external network boundary, not an internal
analytics event sink; its exact behavior is documented in `DATA_AND_STATE.md`.

