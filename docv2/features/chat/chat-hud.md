# Chat HUD

The feature-gated Chat HUD is an always-on-top desktop-control surface observing
the active turn. It gets fresh host-authored per-turn surface context and does
not inherit retained Internal Browser memory. Computer mutation exposure is
separately gated.

Owners: `lib/live-turn-broker.ts`, session stream modules,
`app/api/session/live-turn/route.ts`, `electron/chat-hud-*.js`,
`components/chat-hud/`.

The HUD is excluded/arbitrated from captures and clicks. Fixture success does
not prove real-display exclusion, click-through or multi-monitor behavior.

Verify: `verify:chat-hud`, steering/system prompts, typecheck/build and real
display proof. Recheck the plan status before claiming full qualification.
