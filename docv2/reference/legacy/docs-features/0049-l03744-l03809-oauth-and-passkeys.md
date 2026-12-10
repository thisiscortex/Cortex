### OAuth and passkeys

Cross-origin sign-in flows can move into native popup windows. Ordinary
ElevenLabs login keeps Firebase's same-origin intermediate handler in the
initiating Cortex Browser tab so its session storage survives; the later Google
window still uses the federated popup policy. The fixed Voice TTS setup retains
its narrower managed popup contract in the same persistent partition.
Protected popup
close behavior prevents premature provider-driven close during auth. When a
ChatGPT OAuth popup reaches a terminal authenticated URL, the native controller
flushes the shared session, navigates the docked browser, focuses it, and closes
the popup. Any other sign-in popup (a promoted redirect or a federated
`window.open`) is handed off the same way once it lands back on the origin that
opened it at a non-callback URL; a `window.open` popup first gets a short grace
period to post its result to the opener and close itself. A page's own `window.close()` closes only that page, never the Cortex
workspace: a popup, detached or extension window closes its own window (still
behind the OAuth close guard), and a docked tab closes only when a script opened
it or it has one history entry, as in Chrome. Otherwise the tab stays open and
records the Chrome console warning. This keeps an agent-opened OAuth
"you can close this window" page, such as the Google Cloud loopback page, from
closing Cortex. That page also tries to close itself only once. Google passkey challenge detection exposes focus/close/alternate-
sign-in recovery. Claude CLI login uses the same internal browser flow on
Apple Silicon macOS (including Rosetta) and Linux, and separately observes the
native popup list for automatic code submission. Windows and Intel Macs use the
default external browser, with a restart button and pasted authorization-code form;
CLI completion is also detected automatically. The login API selects the flow
from host hardware rather than the browser's `MacIntel` platform label. An x64
Mac whose Apple Silicon hardware probe fails uses the external flow. External
login leaves any open internal browser alone. Federated login windows match the docked opener's sandbox state (Electron 45
severs `window.opener` on a mismatch) and run without the browser
preload, automatic diagnostic debugger or registered page injections. They
retain their browser cookies and window opener for manual account approval.
Google may still refuse an embedded browser as insecure; retrying a nonblank
security-rejection page is not evidence of a renderer failure. Continue with
email on Claude remains an in-app alternative. Native browser views and
federated popups retain Electron's original runtime/app user-agent tokens and
actual OS/Chromium version. Rewriting that identity to look like stock Chrome
can trigger Google's insecure-browser rejection after submitting an identifier;
top-level Google OAuth responses relax only COOP in the Cortex partition so the
provider popup can return its result to the Claude.ai opener. A normal popup
close can precede the docked callback and is not treated as failure. If the
popup stays blank or loses its renderer, Cortex closes the browser surfaces,
cancels the stale CLI login process, and retries once instead of leaving a
black child window above the app.

Electron 45 adds a macOS-native platform-passkey path for the native Internal
Browser. Packaged macOS startup configures Electron's system credential-provider
sheet once, and the persistent browser session binds the WebAuthn authenticator
callbacks without exposing account or credential choices to the renderer or an
agent. Browser snapshots report only a bounded `passkeys` status: configured
runtime remains `qualification: "unverified"` until the signed app and a real
relying party pass physical verification; unsupported platform/runtime,
unpackaged development, missing API and configuration failure are explicit
unavailable states. Cortex never logs or persists WebAuthn challenges,
credential IDs, assertions, QR payloads, user handles or account names.
Web-only Next has no Cortex Browser or passkey path.

This source support is not a production claim. Fixed-domain native passkeys
still require an embedded provisioning profile, application identifier,
Associated Domains and matching relying-party AASA. Cross-device QR for
arbitrary relying parties additionally requires Apple's managed browser
public-key-credential entitlement. Cortex does not currently possess or ship
that approval/provisioning evidence, and signed packaged physical QR proof is
pending. Existing alternate-sign-in recovery stays available when native
authority is absent.

