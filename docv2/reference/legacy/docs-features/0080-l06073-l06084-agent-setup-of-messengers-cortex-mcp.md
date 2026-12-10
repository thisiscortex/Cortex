### Agent setup of messengers (Cortex MCP)

An agent can configure and operate WhatsApp auto-reply, Telegram auto-reply,
Cortex Reflex and the Accountant on the user's request through the
`messenger-tools` guide and the `whatsapp_*`, `telegram_*`, `cortex_reflex_*` and
`accountant_*` Cortex MCP tools: read status and the next missing step, start or
stop, choose signed-in providers and system prompts, store the owner's Telegram
`api_id`/`api_hash` (from my.telegram.org), manage Accountant companies, Google
Sheets/Drive sync and instructions. Risky changes show an approval card; QR
scans, the Telegram two-step password and provider sign-in stay with the user in
the Cortex panels. An agent can also message people on the owner's request (`whatsapp_send_message`, `telegram_send_message`: up to five recipients, exact numbers and text on one approval card, per-recipient results, replies answered by auto-reply with a note of what was sent) and choose **who each bot answers** (`*_reply_scope_set`: everyone by default, or only an allowlist), manage each bot's **reply limit** (`*_reply_limit_set`: at most N replies per person in M minutes) and each bot's **Do not auto-reply** list (`*_blacklist_set`), which is also editable in the WhatsApp panel and the Telegram settings. The Telegram worker lives in the add-on package: `scripts/telegram-autoreply/worker-update/` holds the update to apply to its source repository, and until an add-on release includes it, Telegram sending and its list are not active. All of this works per WhatsApp account, and an agent can manage accounts, contacts' own personas and conversations, and set up several Accountant companies at once with a dry-run plan and a single approval card (`accountant_setup_apply`). Cortex Reflex can also be tested end to end by an agent: turn it on, create or pick a session, send a real trigger through the hosted webhook and follow it to `done` or `failed`. See `docs/INTERFACES.md` (“Messenger MCP tools”).

