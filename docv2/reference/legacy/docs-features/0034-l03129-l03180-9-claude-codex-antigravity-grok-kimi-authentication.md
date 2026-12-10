## 9. Claude/Codex/Antigravity/Grok/Kimi authentication

Each CLI provider has a status route and setup card. Login flows start a
tracked child/PTY process and expose bounded output/status; Claude and Codex
may route an auth URL/code through the internal browser. Kimi starts
`kimi login --json`, opens the extracted device-authorization URL, shows the
user code, and polls CLI auth status until the account is ready. Antigravity,
Grok, and Kimi also have install progress routes when the CLI is absent.
Kimi installation runs Moonshot's fixed official bootstrap script, which
installs `uv` before installing Kimi Code CLI; it never assumes a bare `uv`
command is present in the packaged app's PATH.

The About modal has a separate **CLI updates** section for Claude, Codex,
Antigravity, Grok, and Kimi. It performs vendor version checks only after the user
presses **Check for updates**, then shows the resolved executable, installed and
latest available versions, ownership, and an explicit Install/Update choice.
Updates use fixed vendor commands, preserve authentication/configuration, and
are blocked while any turn using that executable is active (including a Local
turn for Codex). Explicit `*_BIN` overrides and unrecognized
package-manager/custom paths are visible as externally managed and are never
overwritten. The provider setup cards remain the first-install/authentication
flow; version replacement belongs to this About-modal lifecycle. An older
Windows Codex standalone layout requires the vendor's one-time interactive
PowerShell migration and is shown as such instead of being modified from the
non-interactive app job. When the branded Windows installer has redirected
output, it opens a normal PowerShell window for that vendor confirmation.
Claude Code's native updater honors its configured update channel and minimum
version; its public-latest indicator can therefore remain newer after a
successful, verified channel-respecting update. Ordinary Claude and
Antigravity status/login/model/turn commands suppress those CLIs' native
self-updaters, so replacement happens only through this explicit flow or a
user-run platform installer.

The Cortex MCP exposes `provider_cli_status`, `provider_cli_update`,
`provider_cli_operation_status`, and `provider_cli_update_cancel`. Install or
update always receives a mandatory exact Allow card, then uses the existing
fixed-command manager and executable readback. Failed receipts contain only
bounded local diagnostic stages; Sentry reporting and local evidence finish
independently. `cortex_update_status` is read-only: applying a Cortex update
remains a human UI action because it restarts the app and current session.

Antigravity CLI authentication is separate from the Gemini/Grok Browser
partition: its **Sign in with Google** action completes the `agy` CLI OAuth
flow, while a page already open in Cortex Browser does not satisfy the CLI
credential check. A previously selected Grok page is not an Antigravity login
redirect; Gemini and Grok web-history login actions are source-bound to their
matching first-party hosts.

Provider runners translate logged-out errors into structured `auth_required`
stream events so the UI can replace a generic failure with the correct setup
card.

