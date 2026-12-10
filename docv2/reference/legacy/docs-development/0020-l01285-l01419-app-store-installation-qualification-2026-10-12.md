#### App Store installation qualification (2026-10-12)

The 44-listing installation audit of installed Cortex 1.0.169 was followed by
real App Store retries in the coordinated source Electron host on Windows x64,
using Node 22.23.3 and the source project's pinned Bun 1.3.14. Eight previously
failing host installs succeeded: GitNexus, Office Preview, Crucix, OpenMontage,
Chrome DevTools MCP, Travel Flights, Dopamine and Cortex Builder. This brought
the local installed flag count to 27; the count is not proof of every app's
account-dependent functionality. Builder's interrupted source tree was retained
in a separate backup before preparing its new checkout. Its source UI reported
Ready. AI Trader opened the login screen on two source-host launches, and the
real Chromium regression verified distinct field labels and a responsive timer.
Crucix opened its native dashboard and completed a data sweep. OpenMontage's
installed Python tool discovery completed; optional API/GPU/HyperFrames setup
remained outside the required installation result.

GitNexus, Office Preview and Travel Flights answered MCP initialize/tools-list
requests. Meetily 0.1.4, MarkItDown 0.1.0 and Video Use 0.2.1 were repaired in
separate owner-source fixtures and passed the real engine's installation,
managed health and uninstall ladder. These proofs use `local-checkout` trust;
the fixes need owner releases and signed registry publication before the normal
Store packages are repaired. Cached signed packages and production receipts
were not rewritten. Account login, trading, messaging, publishing, microphone
recording and physical calls were not tested. Unsupported platform artifacts and
the Book to Skill/I Have ADHD hosted authorization 404s remain blockers.

Use `verify:windows-appstore-install` for actual native npm/literal argv/LF
checkout proof, `verify:windows-appstore-service-stop` for a live identity-probe
outage followed by verified exit and directory removal, and
`verify:ai-trader-page-bridge` for the hidden Chromium fixture. The service test
is compiled with Bun and executed by Node, matching the production host runtime.
Run shared engine/npm-strategy tests with Node 22 and a TypeScript loader when
qualifying Windows: direct Bun 1.3.14 execution currently fails its named-pipe
listen fixtures. Both shared tests passed under Node 22. The broader Builder
verifier retains its unrelated POSIX mode assertion failure on Windows, and the
CRM verifier retains its existing Grok MCP queue source assertion failure;
neither gate was weakened. CRM's real Store retry now reports macOS-only before
its cleanup runs. Local detailed evidence and reviewable owner patches live in
ignored `.cortex-run/appstore-windows-fix/`. This is source-host proof, not a
signed packaged release qualification.

The subsequent compatibility pass limits LF checkout configuration, replacement
removal retries, stricter process-exit handling, Builder checkout detection,
Python encoding overrides and associated-label lookup to Windows. macOS keeps
the pre-fix commands and behavior. `verify:appstore-platform-isolation` compares
macOS fetch, replacement, checkout, npm, shutdown, Chrome probe, Dopamine and
Builder contracts with source commit `0376345e`; the separate Chromium platform
fixture compares macOS label behavior and exercises the Windows branch. The
owner-patch parity fixture additionally preserves Meetily directory durability,
MarkItDown environment and Video Use spawn options on macOS. Physical macOS
testing was not available. Callbot is outside this repair;
the existing macOS-only runtime restrictions remain enforced. Evidence for this
pass is under ignored `.cortex-run/appstore-windows-macos-isolation/`.
On 2026-10-13, the final Node 22 production build, typecheck, shared engine/npm
tests, Windows native command/shutdown proofs and both Chromium fixtures passed.
The three owner patches apply to the cached original packages; local MarkItDown
and Video Use retries passed installation and uninstall after platform isolation.
Fixture profiles are removed by a Node parent after Electron exits, avoiding a
Windows profile-lock error during `will-quit`. No fixture process remained.
The local GitNexus index refresh has a separate `Property.property_fts` UTF-8
failure; its repair attempt also failed. Symbol lookups from that refreshed
index are incomplete, so source callers and the frozen parity fixtures supplied
the final scope checks. This is an indexing-tool limitation, not a passing gate.

The 2026-10-13 continuation traced the two authorization 404s to GitHub repository
transfers: the old signed API asset URLs return 301 to numeric repository URLs,
and dropping the source token at that hop produces 404. The Windows downloader
now retains it only for one first-hop permanent redirect to the identical asset
on the same HTTPS GitHub API origin. `verify:windows-appstore-download` covers
the transfer, unsafe path/asset/query/status variants, later redirects, token
removal at storage, and unchanged macOS/Linux behavior. Live signed-registry
resolution returned both original archive hashes. I Have ADHD 0.1.0 passed
isolated production-engine installation and uninstall with `registry` trust.
Book to Skill 0.1.0 now reaches its actual `darwin-arm64` artifact restriction;
Windows installation remains unsupported and its fixture cleanup passed.

The three app-owned repairs are now reviewable in
`release/appstore-windows-fixes/`, with source versions and before/after hashes.
`node scripts/verify-appstore-windows-owner-patches.cjs --packages-root <cache>`
applies them only to owned temporary copies and checks exact results and syntax.
It disables Git autocrlf for that child invocation, keeping the delivered LF
bytes independent of the user's Git settings. Cached signed packages and
installed app trees are never rewritten by this verifier. These owner patches
still require fresh app releases before normal Store installation is repaired.
All three patched archives also passed actual loopback download, ephemeral-key
signature and archive/hash validation, production-engine installation, managed
health and uninstall. The fixture keeps its cache, app/native/provider/model
roots isolated and does not publish or alter the production registry. Detailed
results live in `.cortex-run/appstore-windows-fix/owner-archive-tests/`.
I Have ADHD additionally completed the normal Store API install on the source
host with the original published archive hash and a `registry` receipt.
The download verifier compares macOS request URLs, redirect mode and headers
against actual source commit `0376345e`, in addition to its Windows cases.
The continuation's full production build did not complete: Webpack reported
`ENOSPC` while writing its cache, then the shell reported insufficient disk
space for the build log. This is not a passing build of the follow-up patch.
The earlier successful build above predates this downloader change. Repeat the
full build after freeing disk space. The separate source-host window and its
owned Next/Electron tree were closed; all owner-archive test services exited.
The first visible Store retest was blocked because a notification-permission
prompt required user action. Normal API installation proof is recorded above.
Automatic approval review rejected deletion of the owned `.next-dev/4310`
generated cache with `blocked by policy`, so that cache was left intact.
The final Node 22 typecheck and `git diff --check` passed. Cleanup readback found
no test host or owner-archive processes and no listener on the test port 4310.
Current HEAD and the user's `version.json` bytes were preserved; this
continuation made no commits or pushes.

After the user dismissed the prompt, the resumed Computer Use retest confirmed
I Have ADHD's visible Manage details show Installed 0.1.0 after a host relaunch.
Book to Skill's actual Store install retry downloaded its package and displayed
the `win32-x64` / `darwin-arm64` artifact restriction instead of the authorization
404. AI Trader was activated through its normal native install disclosure in
the isolated Electron profile, then opened its Login screen with distinct
account/public-address and API-wallet-private-key labels. It did not remain on
Loading. No credentials were entered and no trading was performed. The AI
Trader window and isolated Cortex host were closed through Computer Use; its
Next/Electron launcher exited cleanly. UI text evidence is saved under
`.cortex-run/appstore-windows-continue/ui-*.txt`. The owner patches still need
releases.

The 2026-10-13 pre-push check exported the exact staged tree, excluding the
user's separate `version.json` change, after incorporating remote commit
`d59fb5db` without switching the detached checkout. Node 22 typecheck, shared
engine/npm tests, native Windows install/download/shutdown proofs, both Chromium
fixtures, host/owner macOS contract comparisons, owner patch/hash checks and
Chrome DevTools/Dopamine/Crucix/private-artifact verifiers passed. The complete
Next production build also passed. Its verification process disabled only
Webpack's filesystem cache to fit the available disk space; production source
and configuration were unchanged. Next's standard generated type declarations
were prepared in the exported tree before standalone typechecking. Detailed
results are under ignored `.cortex-run/appstore-windows-prepush/`. Test processes
exited and the Store test port was closed. Physical macOS testing was not
available, and the unrelated Builder/CRM/GitNexus limitations above remain.

