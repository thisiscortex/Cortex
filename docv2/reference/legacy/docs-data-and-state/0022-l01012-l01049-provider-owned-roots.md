### Provider-owned roots

| Provider/source | Location | Owner |
| --- | --- | --- |
| Claude subscription OAuth | Each app's own login: macOS Keychain `Claude Code-credentials-<hash of <data dir>/claude-login>`, or the protected `.credentials.json` in `<data dir>/claude-login/` elsewhere, together with that store's `.oauth_refresh.lock` (`electron/claude-login-store.js` sets `CLAUDE_SECURESTORAGE_CONFIG_DIR` for the server unless the user set it). The shared Claude Code login (`Claude Code-credentials`, `~/.claude`) is left to the terminal CLI, Claude Desktop and IDEs; `~/.claude` still holds sessions, projects and settings. | Claude Code; Cortex reads it for quota and expiry and never runs `claude auth login`/`logout` (the CLI's re-login clears the stored credential first). To renew an expiring login it starts one unstoppable `claude … /config` that performs the refresh (`lib/claude-login-refresh.ts`). Cortex writes no credential store and exposes no token through routes/logs. `CLAUDE_SECURESTORAGE_CONFIG_DIR` takes precedence for storage scope. |
| Claude CLI projects/transcripts | `~/.claude/projects` | Claude Code |
| Claude skills/plugins | `~/.claude/skills`, `~/.claude/plugins` | Claude Code |
| Codex rollouts | `~/.codex/sessions` | Codex CLI/app-server |
| Codex skills/plugins | `~/.codex/skills`, `~/.codex/plugins/cache` | Codex |
| Codex auth | `$CODEX_HOME/auth.json` or `~/.codex/auth.json` | Codex |
| Cortex-managed Claude/Codex API keys | `<CORTEX_DATA_DIR>/provider-auth/{claude,codex}.json` | Cortex; private directory/file permissions (`0700`/`0600` on POSIX and current-user/SYSTEM ACL on Windows), atomic non-symlink writes, input-only routes and redacted status. The record also holds the selected mode and a random non-secret revision. Claude reads the active key through a fixed helper. Codex transfers it only to an ephemeral app-server auth store, leaving provider-owned OAuth unchanged. |
| Codex daemon settings | `~/.codex/app-server-daemon/settings.json` (`remoteControlEnabled`) | Codex CLI; Cortex's Codex Remote Control switch changes it only through `codex remote-control start` / `codex app-server daemon disable-remote-control`. Pairing codes are kept in server memory only |
| Meta harness sessions, skills, plugins | `STATE_DIR/.meta-model-api/codex-home/{sessions,skills,plugins}` | Cortex-owned isolated Codex harness; never normal Codex home |
| Antigravity agent history | `~/.gemini/antigravity/...` | Antigravity |
| Antigravity IDE history | `~/.gemini/antigravity-ide/...` | Antigravity IDE |
| Writable `agy` conversations | `~/.gemini/antigravity-cli/...` | `agy` CLI |
| Grok sessions/config | `$GROK_HOME` or `~/.grok` | Grok Build CLI |
| Kimi sessions/config | `$KIMI_SHARE_DIR` or `~/.kimi` | Kimi Code CLI |
| Claude Desktop/Cowork | macOS Application Support or resolved Windows MSIX LocalCache | Claude Desktop |
| Callbot installation and configuration | Official app: `/Applications/CallBot.app`; Builder own build: `/Applications/CallBot Development.app`; shared driver: `/Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver`; configuration: matching `~/Library/Application Support/<app name>/.env` | The verified release owns its app bundle and prebuilt driver; CallBot owns runtime/configuration data, while Cortex updates only curated settings. Removing one identity retains the shared driver while the other app exists and never removes a user-owned `~/CallBot` checkout. |
| Dopamine provider plugins | `~/.codex/plugins`, `~/.claude/plugins` | Installed/removed through provider CLIs from the marketplace bundled in the managed add-on; provider caches remain provider-owned |
| Postiz configuration and provider credentials | Cortex Postiz state root (`config.json`, `postiz.local.env`) | Cortex; files are owner-only local state and secret values are redacted from normal renderer reads |
| Skool Social | `STATE_DIR/skool-social/<group>/` plus Electron `userData/skool-social-write-caps.json` | Cortex-owned owner-only stores: supplementary roster `state.json` with a validated-page checkpoint and hashed last-page fingerprint, interruptible feed-harvest `harvest-state.json`, and deduplicated `members.jsonl` rows labeled by source (`author`, `poll_voter`, `liker`, `commenter`, `contributor`, `hydrated`, or `roster`) and profile completeness. The next harvest replaces a completed `harvest-state.json` with a page-1 scan state; `refresh: true` does the same for an in-progress state. Neither path deletes `members.jsonl`. A repeated or mostly overlapping roster source page is not written and does not advance its checkpoint. Rows hold published social channels/bio URLs but omit email by default. The native write-cap file records the account-wide daily limit for the exact first-option unanswered-poll vote; it never stores cookies or browser tokens. The transcript download route may read only a fixed non-symlink email-redacted `members.csv` below this root; cookies, session tokens, passwords, and browser search-result page content are never persisted. |

Cortex parses these stores but should not rewrite them except through provider
CLIs/APIs or explicit supported deletion. Schema changes are external and must
fail defensively.

Session export is a generated download, not a new transcript store. Cortex
reads the provider-owned conversation through its normal engine parser, builds
a bounded normalized Markdown or JSON snapshot in memory, redacts hidden
runtime wrappers, recognized credentials, and embedded media bytes, then sends
the attachment to the renderer. Full-session and selected-turn exports do not
write under the Cortex state root, Electron `userData`, or the provider root,
and they never mutate the source conversation. A full export reads the complete
normalized provider transcript even when the interactive Antigravity, Grok, or
Kimi view retains only its bounded 240-message window.

