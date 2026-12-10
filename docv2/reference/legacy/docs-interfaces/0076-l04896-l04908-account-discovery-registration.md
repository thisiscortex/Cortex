### Account discovery/registration

`POST /api/track` accepts optional `{ forceCookieRefresh: true }`. It resolves
Claude and Codex account emails locally, immediately returns
`{ ok: true, results: [{ provider, email?, ok, error? }] }`, and starts
best-effort registration of successful email/provider pairs against the hosted
Cortex Reflex service. Registration is independent of the Cortex Reflex toggle;
see `DATA_AND_STATE.md` for the privacy/network boundary. Without the force
flag, Claude resolution is startup-safe: it uses the bounded account-email
cache, or a still-valid decrypted-cookie cache, and reports a provider-local
error instead of opening macOS Keychain. The force flag is an explicit refresh
and may read `Claude Safe Storage`.

