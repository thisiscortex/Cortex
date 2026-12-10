# Main merge comparison — 2026-12-09

Compared range: `b78c13b61..7969722c7` (`origin/main`).

Integrated by merge commit `6505ebef7` on `codex/docs-v2-migration`. The
branch is two commits ahead of and zero commits behind `origin/main` at this
point; it was not pushed as part of the audit.

## Size

- 74 commits including merge commits.
- 572 files changed.
- 34,716 insertions and 4,893 deletions.
- Largest areas: `components/` 173 files, `lib/` 137, `scripts/` 96,
  `electron/` 51, `app/` 34.
- API routes increased from 380 to 396.
- Recognized code/style/template files increased from 3,767 to 3,991.
- Package verifier inventory increased from 462 to 474.

## Product changes

### Mini App platform and Builder

- Session-level Apps toolbar for Cortex, installed apps and development apps.
- Chat-driven Mini App MCP/agent operations, confirmation dialogs and removal.
- Native Electron/Tauri setup progress, build output, storage isolation and
  Windows Rust repair.
- Builder Mini App store preflight/submission/release verification.
- External pinned Mini App CLI SDK replaces the in-repo package.
- Tauri/Windows release and package-manager lock ownership were tightened.

V2 owners: `features/apps/mini-app-platform.md`, `installed-apps.md`,
`builder.md`, `manifest-runtime.md`.

### Access and commerce

- Cortex Pass and Builder Pass gained separate live pricing, checkout, restore,
  congratulation and global access-gate UI.
- Builder Pass now gates App Store/Builder mutations while service outages fail
  open for local workspace access.

V2 owner: `features/apps/passes-and-access.md`.

### ChatGPT web and Dots

- ChatGPT Dots messenger/bubble, unread/activity state, ChatGPT-app hint and
  `dot_message` notifications.
- Fixed ChatGPT markup rendering for components/images/maps/video/writing.
- Inline HTML website/widget previews in resizable side chats.

V2 owners: `features/apps/chatgpt-dots.md`,
`features/chat/web-artifacts.md`, `features/system/web-conversations.md`.

### Sessions and chat

- Five-click Session Debug view with bounded provider traffic.
- Message reveal animation and context/capacity-limit recovery notice.
- Codex turn/session ownership fix and additional action logging.
- Global search date/excerpt/match counts, bounded See more and exact-message
  navigation using live session names.

V2 owners: `features/sessions/session-debug.md`,
`features/chat/message-reveal-and-turn-limits.md`,
`features/system/knowledge-and-search.md`.

### Voice

- Persistent text-only realtime voice history and timeline merging.
- Startup memory, playback-ready receipt, recovery/input-device/turn-health
  ownership and latency measurements.
- Complete playback retention instead of clipped completion.

V2 owners: `features/chat/realtime-voice.md`, `voice-history.md`.

### Desktop and operations

- Claude login callback can read the authorization code from the callback body.
- Native browser pinch zoom.
- Low-disk warning opens in-app Storage.
- Notifications avoid approval UI and carry richer activation metadata.
- Auto-update disabled state no longer performs a release check.

## Documentation integration

- Merge conflict occurred only in `AGENTS.md`.
- The branch kept V2 authority/routing and imported main's new ChatGPT Dots row
  plus the Mini App package-manager-lock invariant.
- Added four route owners: `dots`, `mini-apps`, `session-debug`,
  `web-artifacts`.
- Added seven focused feature cards and refreshed the lossless split for 25
  legacy Markdown files (687 chunks).
- All 12 new package verifiers were attempted: nine passed; Mini App native
  storage live, voice input ownership and unclipped playback remain failed and
  are retained in the generated verification ledger.

## Verification consequence

The previous 2026-12-02 qualification cannot be applied wholesale to this
range. The generated ledger now covers all 474 current verifier names, but
older pass/fail evidence still belongs to its recorded pre-merge matrices.
New/changed product behavior needs the owning focused and live gates before a
release claim.

The post-merge macOS arm64 isolated wrapper subsequently passed at source
`6505ebef7`: production compile/typecheck, Electron packaging, ad-hoc signature
verification, packaged launch and `/api/about`, Mach-O architecture, bundle
budget and packaged realtime voice. This does not close Windows, account,
hardware, notarization or publication gates.
