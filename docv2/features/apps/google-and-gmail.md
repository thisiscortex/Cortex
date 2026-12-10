# Google Account and Gmail Auto-Reply

Google Account setup owns OAuth credentials/scopes and a bounded Google Cloud
MCP. Gmail Auto-Reply is an App Store add-on with worker/vault/classifier state
and host-bridge controls. Consent, send and revocation require dedicated real
accounts.

Owners: `scripts/google-cloud-mcp/`, `lib/google-account/`, Google account UI/
routes, `lib/gmail-auto-reply/`, Gmail UI/routes and the external add-on repo.

Credentials and tokens never enter model prompts, logs, releases or support
archives. Seven-day qualification and provider console setup are external-state
gates, not fixture outcomes.

Verify: Google Cloud MCP/relay, worker/vault and Gmail verifiers, typecheck and
dedicated-account consent/send/revoke evidence.
