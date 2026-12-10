# Action macros

Action macros record/replay bounded computer actions and show a native HUD. The
macro owner validates actions, lifecycle and Stop; recorded UI/page data remains
untrusted and replay is not proof of the intended outcome.

Owners: `lib/action-macro.ts`, `app/api/action-macro/`, Computer Control main,
macro HUD files and `cortex-skills/action-macros/`.

Verify: Computer MCP self-test, macro HUD smoke, platform permission check and
fresh-state verification after replay.

Current packaging gap: the isolated app contains the HUD/main/preload and macro
recorder/server, but not `scripts/verify-macro-hud-smoke.mjs`; the packaged
verifier therefore fails until packaging or the contract is corrected.
