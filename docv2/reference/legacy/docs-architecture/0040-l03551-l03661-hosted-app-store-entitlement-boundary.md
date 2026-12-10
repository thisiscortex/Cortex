## Hosted App Store entitlement boundary

The desktop app never calls Whop directly and contains no Whop product, company,
plan, or API-key credential. `lib/appstore-subscription.ts` stores the
receipt-resolved Whop software license key in owner-only local state and calls
`${SHOP_WEBSITE_URL}/api/appstore/subscription` (default
`https://www.thisiscortex.com`). The hosted `thisiscortex` deployment creates a
checkout configuration with a Cortex completion redirect. After payment, the
local backend forwards the callback receipt ID; hosted code resolves the Whop
payment's membership, validates its product and access, and returns its
`license_key` only to that backend. Later status checks retrieve the membership
directly by that key and return renewal/access-end time. Opening the Store drawer
starts one forced status check and withholds cached active presentation and
renderer action reuse until it settles. A definitive invalid or wrong-product
key clears a recent active process verdict; transport failure remains distinct
but cannot grant through renderer storage. Hosted Cortex status and receipt
validation resolve product/company identity independently of checkout-plan
availability, while checkout alone requires the configured purchasable plan.
For purchase recovery, `electron/whop-purchase-restore.js` checks the active
Browser partition's live root-scoped secure/HttpOnly access and UID cookies
before navigation. It opens Whop login when they are absent/expired, subscribes
to that same session's cookie events and polls every second, then returns the
owned page to its fixed product-specific license target. Each attempt has one
opaque id and page; late reads/cancellations cannot redirect a replacement
attempt. Page destruction, unrelated navigation, Browser Stop/data-clear, bridge
shutdown and timeout release listeners/timers. `components/appstore/
useWhopPurchaseRestore.ts` owns the formerly root-owned pending/capture refs,
private snapshot suppression and unmount/hide cancellation; the coordinator
keeps checkout receipt handling and cross-feature wiring. The cookie predicate
is a navigation hint, never a paid-entitlement decision.

After that preflight, Cortex Browser opens Whop's fixed app launcher, pinned to
the active product's Software-app page, in its existing product-specific
persistent partition. A fixed
Electron helper accepts only `cortex` or `w3i`, only runs on that product's exact
`software.apps.whop.com` experience path, and supplies its own selectors and
product labels. It reads or copies license-key fields and returns bounded
candidate values. `SessionsApp.tsx` intercepts these snapshots before adding the page to
chat context and sends candidates to local `/api/appstore/subscription` action
`license`. The local backend adds the active `productType`, validates each key
through the hosted subscription service, and atomically persists only a valid
status/key pair. This path has no OAuth/PKCE, hosted restore endpoint, signed
claim, local verifier state, Redis, or restore-specific secret. Candidate keys
cross transient renderer memory during this fixed flow but are never stored in
renderer state, transcript, browser context, or logs.
Local flag and script installers force a fresh hosted check and fail closed on
inactive, expired, malformed, or unreachable entitlement responses. The
same rule applies to opening an installed paid product: Next launch routes
validate before starting local services, while native Accountant, Crucix, and
AI Trader IPC handlers call the Next subscription route before showing or
focusing their windows. The renderer's cached state is only a paywall UX
optimization and cannot grant install or Open access.

The hosted `thisiscortex` deployment also owns the GitHub App ID, installation
ID, app-to-repository mapping in `data/listings.json`, and private key. Its
source-token route repeats the active-license check, resolves the caller's
allowlisted `app_id` to the server-owned repository ID, creates a short-lived
RS256 GitHub App JWT, and asks GitHub for a fresh installation token scoped to
that single repository and `Contents: read`. It never accepts a repository ID
from the client, sends no GitHub secret to browser code, sets no-store response
headers, retains no token cache, and maps upstream failures to bounded safe
errors.

On Windows, `lib/callbot-installer.ts` instead runs an in-process task from
`lib/callbot-windows.ts` against the same repository: newest release carrying
`CallBot-Setup.exe` plus `callbot-release-windows-x64.json`, the same exact
manifest rules for target `win32-x64`, a streamed size/SHA-256 check, then the
per-user NSIS installer run silently into `%LOCALAPPDATA%\Programs\CallBot`.

`lib/callbot-updates.ts` adapts CallBot's separate release channel to the shared
App Store update status contract. Disk-only reads use the installed app's
`resources/app/package.json` (Windows) or `Contents/Resources/app/package.json`
(macOS), plus a channel-keyed cache. Only explicit checks and update requests
reach GitHub; draft/prerelease or platform-incomplete releases are excluded.
The selected Builder channel stays owner/tag/identity pinned. The lifecycle
route handles CallBot updates before signed-registry resolution and after the
subscription gate, rechecks the release and passes its exact tag to the existing
checksum/native-payload installer. It verifies the installed version afterwards.
macOS replacement stages app and HAL driver on their destination volumes,
retains old bundles until both moves succeed, and rolls both back on failure.
This is an ordinary failure rollback; a hard process kill or power loss during
replacement can leave backups requiring recovery. Windows reuses NSIS upgrade
behavior. Neither update removes the app's external userData directory. Prebuilt
CallBot installation/update does not require Xcode.

Callbot installation no longer crosses the hosted source-token boundary. After
the normal subscription gate, `/api/appstore/install` delegates to
`lib/callbot-installer.ts`, which runs Cortex's packaged `callbot-install.sh`
against fixed `thisiscortex/callbot-dist`. The script picks the manifest for the
Mac's hardware (`callbot-release.json`/`CallBot-arm64.zip` on Apple Silicon,
`callbot-release-x64.json`/`CallBot-x64.zip` on Intel, detected with
`hw.optional.arm64` so Rosetta cannot mislead it), resolves a release tag,
validates the exact manifest schema and prebuilt qualification, downloads the
declared app archive, and checks byte count, SHA-256, bundle identity, and the
matching-architecture app/helper/driver payload before writing `/Applications/CallBot.app` and
the packaged HAL driver. The credential-free channel intentionally has no
Developer ID or notarization requirement; quarantine is removed only after all
release checks pass. Source, a GitHub credential, npm, Swift, `xcrun`, and Xcode
never enter the end-user install child. The separate explicit Builder channel remains
owner/repository/tag pinned and accepts only the collision-safe development
identity; it cannot satisfy the fixed official prebuilt policy.

For pre-release testing on a developer Mac, start Cortex with
`CALLBOT_LOCAL_RELEASE_DIR=/absolute/dir`, where the directory holds the
manifest and archive produced by the CallBot repository's release packaging
(`scripts/package-macos-release-assets.js`). The installer then copies the
manifest and archive from that directory instead of downloading them, takes the
repository/tag from the local manifest, and runs every other check unchanged:
schema, qualification, app identity, size, SHA-256, and native payload. The
variable is inherited from Cortex's environment only; no UI sets it.

