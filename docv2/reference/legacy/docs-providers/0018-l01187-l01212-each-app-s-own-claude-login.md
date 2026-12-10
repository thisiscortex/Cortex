### Each app's own Claude login

Every Claude Code client on a machine (terminal CLI, Claude Desktop, IDE
plugins, leftover CLI processes) reads and renews the one shared stored login.
Because the refresh token is single-use, any of them refreshing and losing the
reply signs every other one out. A user's diagnostics showed exactly that: the
login Cortex had just renewed died 2-4 hours later while Cortex ran no Claude
work, the stored credential never changed, and Cortex's next renewal got
HTTP 400 and was cleared.

Cortex and W3I therefore each keep their own login.
`electron/claude-login-store.js` sets `CLAUDE_SECURESTORAGE_CONFIG_DIR` to
`<app data dir>/claude-login` (owner-only) for the server, in both the packaged
app and `scripts/electron-dev.js`, unless the user already set it. The CLI then
keeps the credential in a separate Keychain item (`Claude Code-credentials-<hash>`;
a `.credentials.json` there elsewhere) and its refresh lock in that directory,
while `~/.claude` keeps sessions, projects and settings. Every Claude CLI the
server starts inherits the variable (the provider env filters keep it), as do
`claude auth status`, the sign-in card's `claude auth login`, quota reads
(`claudeCredentialLocation`) and the diagnostics. No other tool can read or
rotate the app's grant. Existing users sign in once per app after updating; the
shared login cannot be copied across, since two stores holding one refresh
token reproduce the failure. `~/.claude.json` (account profile) stays shared. A
live isolated-store check confirmed status, renewal, a turn and the transcript
path, with the shared item untouched.

