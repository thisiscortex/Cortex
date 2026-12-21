# Chat HUD

The feature-gated Chat HUD is an always-on-top desktop-control surface observing
the active turn. It gets fresh host-authored per-turn surface context and does
not inherit retained Internal Browser memory. Computer mutation exposure is
separately gated.

The HUD shows no transcript: `HudLiveCard` shows only the running turn or the
latest answer, and ChatView's body appears only for approval cards. "Work on
HUD" on the Jarvis stage stops the call in the main window and restarts it in
the HUD (`lib/voice/hud-voice-handoff.ts`, 20 s one-shot note).

Owners: `lib/live-turn-broker.ts`, session stream modules,
`app/api/session/live-turn/route.ts`, `electron/chat-hud-*.js`,
`components/chat-hud/`.

The HUD is excluded/arbitrated from captures and clicks. Fixture success does
not prove real-display exclusion, click-through or multi-monitor behavior.

Verify: `verify:chat-hud`, steering/system prompts, typecheck/build and real
display proof. Recheck the plan status before claiming full qualification.
