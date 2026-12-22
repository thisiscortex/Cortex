# WhatsApp and Telegram Auto-Reply

WhatsApp and Telegram have independent login/profile, sidecar lifecycle,
provider selection, reply scope/limit/blacklist and logs. The current Core code
still resolves WhatsApp from bundled Core source while Telegram requires an
installed App Store runtime. The external owner verifier builds and installs
both app-owned runtimes. That ownership mismatch is an open P0; do not document
both as qualified installed runtimes until Core and the owner contract agree.

Start/Stop must account for orphaned process groups; “not in UI state” is not
proof a worker stopped.

Owners: external `cortex-messenger-runtime`, `lib/messengers/`, bot/Telegram
managers/config, sidecar process owner, matching APIs/components.

Provider execution profiles are restricted and differ from ordinary chat.
Secrets/session strings must never reach logs/releases/support archives.

The standalone desktop installer installs the Puppeteer JavaScript runtime but
does not make application installation depend on Puppeteer's optional browser
download. WhatsApp provisions or repairs its isolated browser lazily when the
user starts that feature; a browser download failure must not roll back the
desktop application or unrelated support tools.

Current evidence: app-owned darwin-arm64 Telegram/WhatsApp build and release
verification pass; Core Telegram, sidecar and Accountant aggregates pass. Core's
cross-runtime `verify:messenger-runtime` fails on the WhatsApp ownership mismatch.
Real linked-account proof remains separate.

Verify: Telegram/autoreply/sidecar lifecycle suites, the app-owned release
ladder, Core cross-runtime ownership and real disposable linked accounts.
