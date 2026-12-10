### Whop restore login qualification

Run both `verify:whop-purchase-restore` and `verify:whop-purchase-restore:electron`,
Browser action/bridge regressions, typecheck and production build. In a packaged
app with an empty Cortex Browser Whop session, Restore must open the normal
Whop sign-in page; the user completes their own login, then the same page
automatically returns to the active-product Software app and existing hosted
license verification. Repeat with an existing session, expired cookies,
Cortex/W3I profiles, tab close, Browser hide/Stop and retry. Cookie readiness
and local protocol fixtures are not proof of live Whop membership.

`node scripts/verify-whop-restore-electron.cjs --live-login` verifies that a fresh
real Electron partition opens Whop's public email sign-in form without entering
credentials. `--packaged-app <unpacked-app>` loads the controller from the
actual ASAR and verifies its source identity before the native fixture matrix.
Neither replaces a user-completed live Whop login/membership qualification.

`bun run verify:callbot-updates` uses the host platform's installed-app layout and checks platform-aware release selection, manifest/channel rejection, disk-only cache reads, update status readback, already-current completion, and lifecycle subscription gating. On POSIX hosts it also exercises macOS app/driver rollback against disposable folders; Windows explicitly skips that shell-only fixture. It does not install into Applications or certify a physical Windows upgrade.

Windows runtime qualification (2026-10-13): the current checkout's Electron
development app on Windows Arm64 upgraded the official x64 CallBot from 1.3.17
to 1.3.18 through the App Store **Update** button. The real release manifest,
byte count and SHA-256 passed; the existing VB-CABLE device was reused; NSIS
completed and lifecycle readback reported `success`, `Updated`, and 100%.
A fresh release check returned both versions as 1.3.18 with
`updateAvailable: false`, and the Updates tab showed **You're up to date**.
Opening CallBot from My apps launched its Home view with voice agent, PC and
messaging account ready; History still rendered six saved calls and their
existing transcripts. Ten existing configuration/session/log files retained
their SHA-256 hashes, and all 425 inventoried authentication/client/debug files
remained present. This qualifies the development App Store upgrade and reopen
path on this machine; it does not qualify a packaged Cortex release, a clean
install, driver installation, rollback, or a new physical call/audio test.

