### Encrypted local chat lock

Electron main is the PIN/Touch ID key broker and focus/timeout owner.
`electron/chat-lock-main.js` keeps the device secret and biometric/recovery/PIN
attempt envelopes under the active product `userData/chat-lock/`, validates the
workspace top-frame IPC sender and calls only the bearer-authenticated private
Next route. The renderer never receives the device secret, private RSA key or
generation DEK. Development pre-seeds the launch bearer before its older Next
sibling starts; packaged Electron injects it into the managed Next child. Every
provider subprocess scrub removes the chat-lock bearer.

Next owns `lib/chat-lock/`: policy lookup, canonical artifact resolution,
streaming authenticated containers, encrypted manifests, read leases and
materialize/reseal transactions. The provider file exists in plaintext only
while a protected provider turn needs it or after explicit Remove lock.
The Electron broker keeps the existing RSA-3072 and scrypt parameters but uses
their asynchronous APIs so PIN work does not block main-process rendering or
IPC. A seal removes Memory records and then prunes attributable Knowledge Graph
source/entity contributions under the graph lock. New full and incremental
graph writes persist exact per-document contribution ledgers; legacy, edited or
corrupt notes fall back to a full graph rebuild before lock completion.
Normal quit asks Next to seal. Each unlocked policy also starts a detached,
public-key-only guardian from `electron/chat-lock-guardian.js`; if Electron main
dies, it waits for stable canonical files, seals them into a raw recovery
generation and removes plaintext without possessing the PIN/private key. A
`safeStorage` recovery descriptor lets the next launch repair that generation
before the workspace window is created. Physical packaging/Windows Job Object
survival remains a qualification gate. FileVault/BitLocker remains the sudden
power-loss boundary.

`electron/main.js` is the composition root. It should delegate substantial
subsystems to controllers:

- `electron/internal-browser-main.js`: browser tabs/views, diagnostics,
  context, recording/replay, extensions, wallet, popups, and bridge HTTP server.
  Its macOS full-screen extension action popups and sign-in popups are
  independent, non-fullscreenable floating windows; parenting them to the
  full-screen workspace (or letting them take their own full-screen Space) can
  leave its Space black after the popup closes.
- `electron/web-conversation-main.js`: fixed-host Gemini/Grok.com list, read,
  and existing-thread text-send requests through the native browser session.
  Gemini reads and sends use `Session.fetch`; the send form is constructed from
  Electron-only bootstrap values and canonical parent IDs without opening a
  Gemini page. Grok uses a fixed isolated-world same-
origin fetch. Responses are minimized before loopback and no arbitrary
fetch/eval API is exposed. Grok private requests are excluded from retained
browser diagnostic body capture. Their partition-sharing transport pages are
background-only and cannot replace the user's visible Browser tab.
- `electron/terminal-main.js`: PTY lifecycle and renderer events.
- `electron/computer-control-main.js`: loopback action proxy and Electron-side
  macro controller.
- `electron/native-automation-main.js`: persisted recurrence timers,
  wake/relaunch recovery, existing-session dispatch for manually attached
  schedules, and fresh-session dispatch for provider tool-created automations. It
  advances an occurrence before dispatch to prevent duplicate sends after a
  crash and watches the shared store for server-side tool mutations.
- `electron/task-notification-main.js`,
  `electron/task-notification-permission-main.js`, and
  `electron/task-notification-preferences-main.js`: own the metadata-only
  notification feed, focused in-app versus native routing, install/update OS
  permission state, and owner-only delivery/kind/sound preferences.
  The main process polls the feed every 3 s, also while every window is in the
  background, so idle windows do not keep the local Next server busy.
  The explicit Allow button calls a sender-checked native request. Chromium
  permission is only a derived security policy; it is never proof of OS consent.
  macOS uses the in-process Node-API adapter in
  `native/notification-permission/` to query/request UserNotifications under
  Cortex's own bundle identity. Passive checks never call Electron 42's
  `Notification.isSupported()`, whose macOS presenter requests authorization.
  Windows repairs a packaged app's own per-user Start Menu AUMID through
  `electron/windows-notification-shortcut.js` and registers its display name
  under HKCU `Software/Classes/AppUserModelId/<appId>`. WinRT cannot read an
  identity-less desktop app's setting before its first toast. Only an explicit
  Allow may recover `ERROR_NOT_FOUND` (`0x80070490`) by sending a popup-suppressed,
  silent, fixed-content probe, removing it immediately, then reading the real
  setting. Startup/delivery status checks never send that probe. All four SDK
  denial values stay denied and other errors stay unknown; neither registration
  nor Allow writes Windows notification preferences or Group Policy.
  Linux has no
  per-app authorization API and requires explicit Cortex consent. The default
  focused policy preserves exact-target suppression and sends other-session
  events to the visible focused workspace renderer as localized fixed-kind
  toasts. A focused popup/HUD uses native delivery so the alert cannot be lost
  behind a hidden/minimized workspace. Settings may suppress all
  focused events or include the same session, choose system presentation, gate
  each event kind, and choose bundled or opaque-id custom audio. Native
  notifications are silent; the renderer plays the selected sound once for
  either delivery path, while native permission is read lazily once per batch.
  In-app IPC carries the validated workspace label plus kind/provider data,
  never preformatted copy. Per-event delivery failures are consumed and the
  batch cursor advances, preventing already-presented events from replaying.
- `electron/chat-popup-main.js`: maps regular framed, sandboxed popup windows
  by canonical `provider + slug + sessionId`. Its own preload exposes
  ready/close/attention lifecycle methods and a narrow shared-composer bridge
  (dictation and macro permission, reveal, HTML preview); it neither hides the
  main workspace nor shares
  Chat HUD's always-on-top, capture, draft, or Computer policy. Popup close only
  drops that renderer and never Stops its provider owner.
- `electron/preload.js`: narrow, context-isolated renderer API.
- `electron/browser-preload.js`: inspected-element, console, click, and scroll
  events from embedded pages.
- macro HUD files: always-on-top record/replay status UI.
- `electron/pet-main.js`: singleton system-global desktop-pet window,
  multi-display position/edge-snap persistence, global-cursor feed,
  click-through arbitration, a bounded poll of the metadata-only
  `/api/session/running` snapshot, content-aware window resizing, and the
  `desktop-pet:*` IPC namespace. `electron/pet-context-menu.js` attaches the
  native Close Pet menu to that window and routes it through the existing
  persisted enabled setting; it explicitly dismisses native menus before
  capture or coordinate actions, including clicks outside the pet bounds. Its
  restricted `electron/pet-preload.js` exposes only readiness, pointer hit and
  press-drag requests, a no-argument workspace-recovery request, and
  display-only state events. Electron independently validates the pet top-frame
  sender, reads the global cursor itself, and owns both pet geometry and
  workspace recovery; the pet never receives the workspace preload. The Next
  active-turn registry remains the lifecycle owner. `app/page.tsx` routes
  `?cortexWindow=pet` to `components/pets/DesktopPetWindow.tsx` before the
  workspace mounts, so this renderer owns no provider, filesystem, browser,
  terminal, wallet, voice, or automation capability.
- `electron/main-window-recovery.js`: serialized restore-or-create helper for
  the main Cortex workspace. It restores minimized/hidden windows and prevents
  a Dock activation and a pet press from creating duplicate windows.
- `electron/desktop-overlay-arbitration.js`: composes Chat HUD and desktop-pet
  capture/click safety behind `computer-control-main.js`'s legacy arbitration
  option. Capture hides/restores all visible overlays; an absolute pointer
  action relocates every overlay covering the target and restores in reverse
  order, failing closed if any cannot move safely.
- `electron/chat-hud-main.js` (behind `CORTEX_CHAT_HUD`, plans/cortex-chat-hud):
  a second, same-origin renderer for an existing local session's chat surface
  or a provider-only new-session draft that adopts its durable identity after
  the first turn.
  The Next server remains the durable turn/session owner; this controller owns
  only the HUD `BrowserWindow`, its restricted preload
  (`electron/chat-hud-preload.js`), geometry, and the `chat-hud:*` IPC
  namespace. Hiding the main window to show the HUD is routed through
  `electron/attached-view-coordinator.js` rather than an unconditional
  `mainWindow.hide()`, so attached `WebContentsView` surfaces (internal
  browser, HTML preview, AI Trader) don't strand above it. A process-memory
  live-turn broker (`lib/live-turn-broker.ts`, `app/api/session/live-turn/route.ts`)
  lets this second renderer observe the one owner-held NDJSON turn instead of
  starting a second normal POST.
- `electron/chat-popup-main.js` uses the same bounded live-turn broker/reducer
  primitives for a durable local session, but has a separate one-window-per-
  identity policy, regular native chrome, and independent lifecycle. The popup
  renderer mounts `ChatPopupShell`, never `SessionsApp`; it discovers idle peer
  turns, follows a peer's one owner-held NDJSON stream, and returns to discovery
  after terminal reconciliation. Session/provider controls live in
  `usePopupControls`/`PopupComposerActions`; attachment upload precedes the
  existing session POST. `useSessionApprovalSync` reads the process-owned live
  registry for both workspace and popup, including after replay gaps, without
  taking provider ownership or consuming the Live voice approval owner.
- `electron/project-open-with.js` owns the workspace-only app allowlist,
  installed-app detection and fixed-argv directory launch. The project submenu
  resolves provider cwd before calling this bridge; it stores no preference.

Electron has `contextIsolation: true` and renderer Node integration disabled.
Do not bypass the preload boundary by enabling renderer Node access.

Native scheduled turns follow `ChatView` -> `window.claudeSessions.automations`
-> Electron main -> `POST /api/session/[slug]/[sessionId]` -> the selected local
engine. Electron starts the scheduler only after the local Next server is ready.
Timers are process-local, persisted state is authoritative, and startup/resume
reconciliation runs at most one overdue occurrence per task.

Interactive typed turns publish a bounded metadata-only notification edge to
`lib/session-completion-feed.ts`: one final success after a whole `/goal`
request, plus validated approval and shared question-approval edges when they
occur. `cortex_context.ask_user_question` posts its route-scoped turn identity
to `/api/questions/request`, which reuses the approval registry and emits an
`approval` event with `kind: 'question'`; valid legacy `AskUserQuestion` tool
events remain observed as a compatibility edge. It survives renderer disconnect
and excludes native automation; other existing notification owners remain
outside the feed. Electron baselines at launch. Native presentation requires
current OS authorization plus app consent, while focused in-app presentation
does not depend on the OS showing a frontmost-app banner. OS Do Not
Disturb/Focus remains authoritative for native presentation. Custom audio is
copied into Electron `userData` and served only through a restricted opaque-id
protocol; no selected source path crosses preload IPC.

`electron/task-notification-activation.js` focuses an existing pending owner
without closing the HUD or navigating a different main session. When no durable
owner is visible, it opens the regular chat-only observer to reconstruct pending
cards. First-turn notification ids are separate random identifiers, bound to
the live main/HUD sender and adopted to durable identities in a bounded
process-memory map.

The broker's observer-only `user_message` marks the current request's history
boundary, and `turn_finished` ends the outer request after all goal iterations.
The `approval_resolved` event clears peer cards after the registry decision.
Secondary renderers keep one cursor per request, reconcile unseen terminal
snapshots, and replace the current canonical tail instead of appending duplicate
live history. The HUD typed-send hook is owned by `useHudTypedTurn.ts`; popup
history fetching/paging belongs to `usePopupTranscript.ts`.

All typed local turns also register with `lib/live-turn-broker.ts` regardless of
the Chat HUD feature flag. The broker remains bounded process-memory
observability (16 MiB/20,000 envelopes per turn, 64 retained turns, five-minute
terminal tail), not a second owner or transcript store; publish failure and
observer disconnect cannot affect the owner stream.

