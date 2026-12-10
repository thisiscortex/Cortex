### Google Cloud credential

`<CORTEX_DATA_DIR>/google-cloud/credentials/` (directory 0700, files 0600)
holds encrypted `client.json` and `adc.json` records, the platform-wrapped
`device-key.safe`, and metadata and consent progress with no secret fields.
The host replaces readable legacy plaintext records with AES-GCM records.
It refuses to operate when the platform keystore or the device key is
unavailable. The Google Account disconnect action revokes the grant at Google
and removes the local token. The project and encrypted desktop client remain
for reuse. Providers and third-party MCPs receive no credential or key.
When the pinned Desktop client is already at Google's two-secret limit, setup
can replace only its oldest secret before saving the new encrypted value. That
server-side rotation is limited to once per setup run and is skipped unless the
two creation dates are distinct and orderable; another installation still using
the removed secret must reconnect. The host accepts the replacement only when
the OAuth client ID and project ID are unchanged, seals it atomically and clears
the old local grant before consent creates a grant bound to the new secret.

`<CORTEX_DATA_DIR>/gmail-auto-reply/state.json` holds rules, the chosen
classification `provider` (absent or `null` = Cortex's default), the mail `source` (`google`, or `connector` with the `connectorProvider` whose Gmail connector the account was linked through), activation time,
the Gmail History cursor and per-account message outcomes. It is Cortex's own
file, not the add-on's: uninstalling the `gmail-auto-reply` add-on (installed
under `<CORTEX_DATA_DIR>/appstore/gmail-auto-reply/`) stops the worker but keeps
this ledger, so a reinstall never answers a message twice. Incoming bodies
and generated replies are not cached in this state. Enabled automation passes
bounded email fields and saved rules to the selected Cortex inference provider.

`<CORTEX_DATA_DIR>/gmail-autoreply/<threadId>.json` is the thread journal,
beside WhatsApp's and Telegram's run directories: one file per Gmail thread the
worker answered or held for review (`lib/gmail-auto-reply/threads.ts`), with
each handled message's sender, subject, a 4,000-character excerpt, the outcome,
the matched rule and the reply sent, plus `resolvedAt` once the user marks a
held message handled. Skipped mail is never written. The sidebar keeps which
thread updates were opened in `localStorage`
(`cortex.gmailAutoReply.seenThreads.v1`, unread dots only). The
sidebar's Auto-reply tab lists these threads; uninstalling the add-on keeps
them. Private, mode 0600, never packaged.

Google MCP attachment saves and Drive exports write only beneath the active
session workspace's `google-downloads/` directory. Existing files are never
overwritten; upload and attachment sources must resolve to regular files inside
that same workspace. Google file/email content is returned as explicitly
untrusted data and is not added to Cortex state.

