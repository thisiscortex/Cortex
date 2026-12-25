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

Send, reply, forward, draft-send, Drive share and trash show the resolved
operation on a Cortex card with Deny, Allow once and Approve all. Approve all
(and Full mode) skips these cards for the rest of the conversation, including
public link sharing. No per-action "always allow" is offered. Read-only turns
still refuse them.

Verify: Google Cloud MCP/relay, worker/vault and Gmail verifiers, typecheck and
dedicated-account consent/send/revoke evidence.

The setup wizard (`electron/google-account-setup.js`, scanner in
`electron/crm-oauth-capture.js`) never ends on a step it cannot do. A stalled or
unfamiliar Console step, or an overrun deadline, shows the Google window
(`assist` phase); the user does that step and scanning carries on. Time spent in
sign-in, terms or assist does not count against the deadline. Only an
organization policy block, a project quota with no usable project, a closed
window and load/credential failures end setup. A window smaller than 1440x900
lays the Console out at that size and scales it down. A saved client whose
project is gone is replaced; an existing project is identified by its ID, not
its name.

Fallback from chat: the `google_cloud_setup` MCP tool (after an approval) runs
the same wizard on a visible Internal Browser tab, through the token-gated
`google-setup` bridge action (`lib/google-account/setup-bridge.ts`). It keeps
the browser's Google sign-in, returns only the phase, and then opens the Google
consent page on that browser itself (`authUrl` is returned only if opening it
fails). Its approval card is the normal one, so "Approve all" skips it. Cortex
Settings and Accountant share this one credential. Where Google offers several
support emails or several same-named projects, setup takes the first. Settings
→ Open Google issues a fresh consent link when another caller started the
pending one.
