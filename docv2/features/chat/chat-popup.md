# Chat popup

The regular chat popup is a separate Electron/renderer surface for a session,
with bounded URL/identity, transcript rendering and live-turn observation. It is
not the Chat HUD and does not inherit HUD-specific Computer behavior.

Owners: `electron/chat-popup-*.js`, `components/chat-popup/`,
`components/secondary-chat/` and shared transcript/session APIs.

Verify: popup URL/preload/main tests, Markdown surfaces, transcript renderer,
typecheck/build and real Electron open/close/session switching.
