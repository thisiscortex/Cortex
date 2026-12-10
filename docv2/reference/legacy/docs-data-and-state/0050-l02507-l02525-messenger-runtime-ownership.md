### Messenger runtime ownership

The `whatsapp-autoreply` and `telegram-autoreply` App Store roots contain only
replaceable runtime/dependency/browser artifacts. Pending login QR files are
written owner-only and their token/ASCII QR is not logged. Legacy messenger secrets,
state/QR/log files, per-platform workspaces and company data remain under
`STATE_DIR`; they are never copied into an archive or the app root. Ordinary
uninstall removes the runtime and clears enabled providers while retaining
authentication and workspaces. Explicit Unlink remains the only login removal
operation. Core is the single writer of shared `sessions.json`: workers submit
one validated platform key over private IPC; Core rereads and atomically
renames a mode-0600 map. A malformed existing map is preserved and rejected.
Starting a new Accountant conversation replaces only the selected account/group
entry with a null active session and a `previousCompanySession` identity.
Worker updates preserve that previous identity when adopting the new session
for the same company. Provider transcripts and company files remain in place.

`STATE_DIR/callbot-update-cache.json` stores only the last validated CallBot release tag and selected repository/platform/Builder-tag key. Disk-only card reads never reach GitHub. Explicit checks use public GitHub release metadata and manifests without credentials. Updates preserve CallBot userData, `.env`, sessions, history and logs. macOS transient `.cortex-new-*`/`.cortex-backup-*` bundle siblings are cleaned on normal success or rollback; interrupted replacements may leave recovery artifacts.

