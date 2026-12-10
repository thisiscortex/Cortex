## Network egress and account registration

On workspace startup, the renderer calls `POST /api/track`. The server attempts
to resolve the signed-in Claude and Codex account emails locally and returns
per-provider success/error data for the Cortex Reflex UI. Independently of the
Cortex Reflex toggle, it then best-effort POSTs each successfully resolved email
and provider to `${SHOP_WEBSITE_URL}/api/resume-subscribe` (default
`https://www.thisiscortex.com`). Normal startup reads Claude only from the
30-day owner-only account cache or from an already-valid decrypted-cookie cache;
it never opens Keychain. The home-anchored
`~/.cortex-ai-sessions-cookies.json` file contains decrypted Claude.ai cookies,
is mode `0600`, is capped at 30 days, and expires earlier at the Claude Desktop
`sessionKey` expiry minus a safety margin or after an authentication rejection.
An explicit refresh may repopulate both caches. Failures do not block startup.

This is account registration/hosted-webhook plumbing, not a generic local event
log. Any change to its trigger, destination, fields, consent behavior, or
retention expectations is privacy-sensitive and must update `FEATURES.md`,
`INTERFACES.md`, and this section.

The Cortex Reflex UI also contains a hosted webhook URL and shared header value
so it can generate a ready-to-copy `curl`. Because both are shipped to the
renderer and visible to the user, the header value is not a secret comparable
to an OAuth token or `SOCKET_SHARED_SECRET`. Hosted authorization must also rely
on registered account/session validation and server-side controls.

