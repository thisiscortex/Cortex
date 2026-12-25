# WhatsApp and Telegram Auto-Reply

WhatsApp and Telegram have independent login/profile, sidecar lifecycle,
provider selection, reply scope/limit/blacklist and logs. The current Core code
still resolves WhatsApp from bundled Core source while Telegram requires an
installed App Store runtime. The external owner verifier builds and installs
both app-owned runtimes. That ownership mismatch is an open P0; do not document
both as qualified installed runtimes until Core and the owner contract agree.

Start/Stop must account for orphaned process groups; “not in UI state” is not
proof a worker stopped.

Owners: external `cortex-messenger-runtime`, `lib/messengers/`, bot/Telegram
managers/config, sidecar process owner, matching APIs/components.

Provider execution profiles are restricted and differ from ordinary chat.
Secrets/session strings must never reach logs/releases/support archives.

The standalone desktop installer installs the Puppeteer JavaScript runtime but
does not make application installation depend on Puppeteer's optional browser
download. WhatsApp provisions or repairs its isolated browser lazily when the
user starts that feature; a browser download failure must not roll back the
desktop application or unrelated support tools.

Current evidence: app-owned darwin-arm64 Telegram/WhatsApp build and release
verification pass; Core Telegram, sidecar and Accountant aggregates pass. Core's
cross-runtime `verify:messenger-runtime` fails on the WhatsApp ownership mismatch.
Real linked-account proof remains separate.

## WhatsApp accounts and their jobs

Each WhatsApp account has its own linked session, worker process, settings,
contacts and logs. It can do two independent jobs:

- **Auto-reply** to direct messages follows that account's provider setting
  (Off turns it off). The "What each number does" card switches it without
  restarting the worker.
- **Accountant** answers the account's configured company groups. It is the
  `accountant` flag in `whatsapp-accounts.json`, the Accountant switch
  on the same card, in WhatsApp settings and in the Accountant window. It also needs the App Store
  subscription. See [Accountant](accountant.md#which-whatsapp-account).

For a clean split, keep auto-reply on for account 1 with Accountant off, and
keep auto-reply off for account 2 with Accountant on. One number may still do
both jobs; they then share its worker, so Stop stops both.

Registry entries saved before the flag existed count as `accountant: true`, so
an upgrade changes nothing and no session moves. The Personal account keeps
`settings.json`, `.wwebjs_auth/` and `whatsapp-autoreply/`. A newly added
account starts with auto-reply off and Accountant off.

`POST /api/bot` with `{action:"set_accountant", accountId, enabled}` changes the
flag. The worker reads it only at start, so a running account restarts on the
same session. The change is refused while a reply is in progress.

The accounts still share `sessions.json` (keys are namespaced by account) and
the Accountant skill file.

Verify: `bun run verify:whatsapp-multi-account` (includes
`verify-whatsapp-account-roles.ts`, with a fake worker).

## WhatsApp inbound replay protection

The bundled WhatsApp worker shares `bot/shared/inbound.js` between direct
messages and Accountant. It hashes the account, conversation and WhatsApp
stanza ID. It accepts the structured ID and both serialized ID spellings.
Different IDs remain separate even with identical body and timestamp. An
unidentified message keeps its normal behavior and logs `inbound_missing_id`.
This does not coordinate separate linked accounts or independent machines.

Within a worker, reserve before inserting a DM into its quiet-period batch or
a group message into its company queue. Duplicates cannot extend the quiet
period. At dispatch, each message competes for an exclusive file under the
account run directory's `.inbound-v1`. Only winners go into the prompt.
Claim files hold phase markers and a worker PID. A daily sweep on activity
removes claims older than 30 days. Storage failure skips processing.

Preflight errors release the claim for redelivery. A new worker can recover
a preparing claim after the old PID disappears. Seal the claim before any
provider call or reply. A crash or uncertain result after that point needs
review and will not automatically repeat the action. A failed provider call
can produce a fallback reply. A failed WhatsApp send never triggers a second
send. Messages queued only in memory require redelivery after a crash.

Use `messageKey` to correlate `inbound_claimed`, `inbound_finished` and
`inbound_duplicate` in the account event log. Direct batch events carry
`messageKeys`. Count duplicate events separately from unique affected IDs
and from replies. A masked ID only covers the local account and chat.
Run `node --test bot/shared/inbound.test.js bot/accountant/receipt-sync.test.js`
for replay, worker races, restart, send uncertainty and receipt checks.

Verify: Telegram/autoreply/sidecar lifecycle suites, the app-owned release
ladder, Core cross-runtime ownership and real disposable linked accounts.
