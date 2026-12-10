## 22. Telegram auto-reply

The optional Telegram add-on links the owner's own Telegram account by QR code
— the same flow as linking a desktop client — and lets Claude or Codex answer
incoming **direct messages**. Group and channel messages
are ignored and logged; there is deliberately no Telegram equivalent of the
WhatsApp Accountant, so nothing here touches groups, receipts, or money.

Telegram refuses any MTProto connection without an application api_id/api_hash.
Cortex ships no shared pair: the owner registers their own at my.telegram.org
and enters it in the Telegram settings dialog, so a restriction Telegram places
on one user's application never affects anyone else. The pair is stored
owner-only outside `settings.json`, and api_hash is write-only — no route ever
returns it.

Starting without credentials is refused with a message rather than a process
that dies. An account with two-step verification reaches a `password` state and
the sidebar prompts for the cloud password, which is handed straight to the
local process over its private channel and never persisted or logged. A stored
login reconnects without a new QR code.

Exactly one auto-reply provider is enabled at a time, configured separately from
WhatsApp's, so each messenger can run a different provider or none. Contacts are
keyed `telegram:<userId>` in the shared session map, and Claude/Codex run from a
dedicated `telegram-autoreply` cwd. The persona is `settings.telegramSystemPrompt`
and reaches Codex through that directory's `AGENTS.md`, the same way WhatsApp's
does.

Uninstalling the add-on stops the sidecar and clears its providers: the panel
disappears, so leaving it running would keep answering as the user's account
with no visible way to stop it. The stored login is kept for a reinstall;
**Unlink** in the settings dialog forgets it.

WhatsApp and Telegram share one **Auto-reply** card in the sidebar and one
**Auto-reply** session tab, while keeping independent lifecycles, providers, and
logs. The card collapses; its header names whichever messengers are connected.

**Who gets a reply.** By default each bot answers everyone. In the WhatsApp panel
and the Telegram settings, **Auto-reply to → Only these numbers** limits replies
to an allowlist (WhatsApp numbers with country code, or Telegram `+phone`,
`@username`, `id:<n>`); an empty list answers nobody. The **Do not auto-reply to**
list still wins. Both are re-read on every message, so no restart is needed.
Examples in the UI use numbers of several countries (US, UK, Vietnam), not a
single one. The Telegram worker needs the add-on update in
`scripts/telegram-autoreply/worker-update/` to honour the allowlist.

