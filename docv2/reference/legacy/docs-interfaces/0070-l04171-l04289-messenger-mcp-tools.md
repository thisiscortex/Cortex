### Messenger MCP tools

`POST /api/messenger-tools/mcp` uses the launch capability and active
approval-turn binding of the other Cortex MCP routes (192 KiB JSON envelope,
128 KiB result ceiling, no-store). The `cortex` stdio server
(`scripts/cortex-mcp/messenger-tools.mjs`) exposes these 53 tools to typed and
delegated-voice turns; a subagent may call only the read tools:

- WhatsApp accounts: every `whatsapp_*` tool except the account tools takes an optional
  `accountId` (`legacy-default` for Personal, else `wa_<24 hex>`); omitted means Personal and an
  unknown id is refused. Settings (default provider, system prompt, reply scope, do-not-reply list,
  reply limit) are per account and written through `POST /api/bot {action:"update_settings"}`
  (Personal maps onto the global settings); cards name the account. `whatsapp_accounts_list`,
  `whatsapp_account_add` (starts linking, QR shown in the Cortex window; approval),
  `whatsapp_account_rename` and `whatsapp_account_remove` (approval, Personal refused) manage them.
  `whatsapp_auto_reply_set` picks one default provider per account (`claude|codex|grok|antigravity|meta`);
  two `true` flags are refused with `one_default_provider`, all `false` turns auto-reply off.
- WhatsApp contacts and conversations (all take the optional `accountId`; a `key` is a contact key from
  `whatsapp_contacts_list`, and one from another account is `404 unknown_contact`):
  `whatsapp_contacts_list` (up to 100, with a persona preview), `whatsapp_contact_persona_get`,
  `whatsapp_contact_add` (prepares the folder through `PUT /api/messengers/contact-space`; sends nothing, no card),
  `whatsapp_contact_persona_set` (empty text clears it; approval card with the text),
  `whatsapp_conversation_list` (the contact's current provider unless `provider` is given),
  `whatsapp_conversation_select` (pass the contact's `activeSessionId` as `expectedSessionId`; a change
  made meanwhile is `409 conversation_changed`) and `whatsapp_conversation_new`; both need approval and go through
  the same `PATCH` the panel uses, so a signed-out provider, a busy contact and a conversation from another
  contact's folder are refused there.
- WhatsApp: `whatsapp_status` (includes `linked`), `whatsapp_logs`, `whatsapp_set_running`,
  `whatsapp_refresh_groups`, `whatsapp_logout` (approval-gated; unlinks the account so another
  can be connected), `whatsapp_auto_reply_set` (the account's default
  provider and/or `systemPrompt`; existing contacts keep their
  UI-selected provider), `whatsapp_send_message`
  (1-5 `recipients`, `text`, optional `countryCode`; approval card with the exact
  numbers and text; the worker sends through `client.sendMessage` after
  `getNumberId`, one recipient at a time with a pause, and the result lists
  sent/failed/skipped per recipient) and `whatsapp_blacklist_set` (`add`,
  `remove` or `set`, approval-gated; stored in `settings.whatsappBlacklist` as
  international digits and re-read by the worker on every message). The reply
  scope (`settings.<platform>ReplyMode` = `all`|`only` and `<platform>Allowlist`) is set
  through `PATCH /api/settings` from the panels; it is also set by the agent with `whatsapp_reply_scope_set` / `telegram_reply_scope_set`
  (`mode`, `add`, `remove`, `set`, optional `countryCode`; one approval card showing the
  end state; `*_status` returns `replyScope`).
  The per-contact reply cap (`settings.<platform>MaxReplies`, 1–100, and
  `<platform>ReplyWindowMinutes`, 1–1440) is set from the panels through
  `PATCH /api/settings`, which rejects anything but a whole number in range
  with 400. The agent changes it with `whatsapp_reply_limit_set` /
  `telegram_reply_limit_set` (`maxReplies` and/or `windowMinutes`; an omitted
  field keeps its value; one approval card showing before and after; no card
  when nothing changes); `*_status` returns `replyLimit`.
- Telegram: `telegram_status`, `telegram_logs`, `telegram_credentials_set`
  (`apiId`, optional `apiHash`), `telegram_set_running`,
  `telegram_auto_reply_set`, `telegram_unlink`, `telegram_send_message` (phone,
  `@username` or `id:<n>`; a phone that is not a contact is imported for the send
  and removed afterwards) and `telegram_blacklist_set` (`+phone`, `@username`,
  `id:<n>` in `settings.telegramBlacklist`). Sending needs a worker that
  understands the `cortex-send` IPC message (`lib/messengers/send-rpc.ts`); an
  add-on from before that answers nothing and the call reports `worker_timeout`
  with a hint to update it. National numbers (leading 0) take `countryCode`, else
  the country calling code of the computer's time zone (`lib/messengers/contacts.ts`).
- Cortex Reflex: `cortex_reflex_status`, `cortex_reflex_set` (per-provider
  booleans merged with the stored flags; all false stops it),
  `cortex_reflex_webhook` (the copy-curl modal's URL, payload and curl; read-only),
  `cortex_reflex_session_create` / `cortex_reflex_session_status` (one short real
  turn in `<state>/reflex-test` for a signed-in provider; in-memory receipt owned by
  the capability session, approval-gated), `cortex_reflex_test` (sends one real
  trigger to the hosted webhook for an exact session, only while Reflex runs for
  that provider, approval-gated; returns an `mcp-test-*` event id) and
  `cortex_reflex_test_status` (follows that event id through `subscriber.log`:
  `waiting`, `running`, `done`, `failed` with the worker's reason). The webhook
  URL/secret constants live in `lib/reflex-webhook.ts` (shared with the sidebar
  modal); the secret is a client-shipped constant and is never returned by the test
  tools.
  `cortex_reflex_schedule_status` / `cortex_reflex_schedule_set` list, create, change
  (rrule, prompt, name, `enabled`) or remove (`delete:true`) a Cortex schedule on the
  Stimulus session of a Reflex workspace (`lib/reflex-workspace/schedule.ts`, writing
  the `native-automations.json` task the Electron scheduler watches). Only Stimulus
  sessions listed in `reflex-workspaces.json` can be targeted, at most 10 schedules,
  MINUTELY needs INTERVAL of 5 or more, and every change is approval-gated. `fullAccess:true` also sets the Stimulus session to Full access (through `PATCH /api/session/<slug>/<id>`), disclosed on the card: a scheduled run has no network in the default sandbox and no one to approve, so a webhook `curl` fails without it.
- Accountant (all take the optional `accountId`): `accountant_company_set` is the patch-style way to
  create or change one company from only the fields given: `group` is an observed WhatsApp group name or
  `@g.us` id for a new company (needs `language`; `companyName` defaults to the group name and the slug is
  derived and unique) or the company's name, slug or group id for an existing one, which keeps every other
  field and its workspace (the slug cannot change). Two matches are `409 ambiguous_group`; one card lists
  the exact changes and an unchanged request shows none. `accountant_company_conversation_list|new|select`
  address a company by name, slug or group id and use `PATCH /api/accountant` (`new_conversation`,
  `select_conversation`); the active session read before the card is the stale-selection fence, a busy
  company or a worker needing restart is refused by the route, and the provider cannot change.
  `accountant_setup_apply` sets up up to 10 companies (the same patches as `accountant_company_set`) and optionally
  the Google Sheet in one step: every item is planned and validated with the same rules a save applies (a new
  company needs `language` and a valid `reminderCron`), nothing is written if any item fails (all errors are
  returned), `dryRun:true` returns the plan with no card, otherwise ONE approval card lists every change and the
  saves follow. A save is an idempotent patch, so an item skipped for the 45 s call budget is finished by repeating
  the call. The `messenger-tools` skill (`cortex-skills/messenger-tools/SKILL.md`) gives the agent the setup order.
  Report templates are set through `reportTemplateUrl` and read from `accountant_status.googleReports`.
- Accountant (full forms): `accountant_status`, `accountant_company_save`,
  `accountant_company_delete`, `accountant_google_sheets_connect`,
  `accountant_google_sheets_disconnect`, `accountant_sync` (`config|receipts`),
  `accountant_skill_get`, `accountant_skill_set`.

The tools change state only through the routes the panels call
(`/api/settings` PATCH, `/api/bot`, `/api/telegram-bot`, `/api/subscriber`,
`/api/accountant/*`), so validation and entitlement stay in one place. Each
status tool returns a `nextStep` naming what is missing. Anything that can
message people, register the account email, store a credential or move data to
Google first shows a one-shot approval card (`cortex.<tool>`, 48-second wait;
deny or no answer changes nothing, `403 approval_denied`): starting a
messenger, switching a provider on or editing a prompt, saving Telegram
credentials, unlinking, turning Cortex Reflex on, every Accountant write and
sync. Stopping a messenger and switching a provider off need no card. A
provider can be switched on only while signed in (`409 provider_not_signed_in`).
The renderer re-reads App Store install state on window focus and every 8 seconds (`components/appstore/useInstalledProductsSync.ts`), so an app an agent installs with `appstore_install` appears in the Store and the Auto-reply panel without a restart. Telegram tools refuse with `409 not_installed` until the Telegram auto-reply App Store add-on is installed (`telegram_status` then returns `installed:false` and a `nextStep` telling the agent to ask the user to install it), and the Accountant write tools refuse with `409 accountant_unavailable` without the WhatsApp add-on and an active App Store subscription (`accountant_status` returns `available:false`). The WhatsApp and Telegram panels poll their status every 4 seconds while idle (2 seconds while active), so a sidecar an agent starts opens its QR pop-up for the user at once; the QR itself is rendered only by the panel, never returned to the agent. Secrets stay out of the agent: WhatsApp/Telegram QR payloads and the Telegram
two-step password are never exposed (the user completes them in the panel),
`api_hash` is never returned, logged or shown on the card, and the status tools
report only presence. The `api_hash` argument of `telegram_credentials_set` does
appear in the provider transcript, so the guide tells the agent to pass only a
hash the user handed over. `scripts/verify-messenger-tools.ts` and
`scripts/verify-messenger-tools-route.ts` (`bun run verify:messenger-tools`)
cover the contract, the real approval flow and the secret guarantees.

