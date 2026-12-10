### Gemini and Grok.com web chat

The main chat stage exposes one floating side-chat selector for **ChatGPT**,
**Claude.ai**, **Gemini**, and **Grok.com**. The anchor shows the currently
selected side chat, a hover/focus fan switches brands, and the remembered
choice is scoped per local provider so each provider can keep its own pairing.
Selecting a different local provider closes the current popup but does not wipe
that provider's stored side-chat choice. Only one side chat is visible at a
time.

Gemini and Grok.com remain the text-only, existing-thread side chats in that
selector. They list up to the provider's current 100-conversation window,
support explicit refresh/load-more, and open normalized, chronological text
transcripts without competing with the terminal or native Browser dock.
Their search loads that bounded 100-conversation recent window and matches
conversation titles plus bodies from conversations opened during the current
renderer session; it does not claim account-wide body search.
Selecting **Open as full chat** hands the canonical transcript to the main chat
view. Reopening a minimized transcript rereads it before enabling its composer,
so work completed elsewhere is not overwritten from a stale side-chat snapshot.
An unsent popup draft moves with that handoff and is consumed once by the main
composer; it is not replayed when the conversation is opened again later.

The side-chat composer can send a bounded text turn to an existing conversation,
but there is no web-conversation create, delete, rename, attachment proxy,
or polling action. Sending has no Stop action: the composer stays busy until
Electron confirms the provider-owned readback, then atomically replaces the
optimistic transcript. A bounded transcript warning identifies provider content
that Cortex could not render, including mixed text-plus-asset responses. While
that confirmation is pending, the popup keeps the transcript busy and shows
elapsed wait time instead of looking frozen.

Finalized assistant turns in any web-conversation popup can also surface a
complete HTML document returned inside an `html` code fence, even when that
message is an intermediate row collapsed into the turn's Work disclosure. The
popup registers the newest document in a bounded process-memory snapshot and
shows a compact card that expands a height-bounded, script-enabled but
origin-isolated/CSP-sandboxed iframe only on **Preview**. It also offers
**Open in Internal Browser** through the normal workspace-owned browser
navigation path. Each card belongs to the assistant turn that produced its HTML;
a later turn creates a new versioned card while the earlier card stays in chat
history. Remote popup Markdown explicitly has no local cwd, so a model's
`index.html` or `sandbox:/mnt/data/index.html` wording cannot become a false
project-file Open/Install action. User-authored HTML never registers.

Every open side-chat transcript has a shared Usage control. Gemini and Grok.com's
text-only composer keeps **Plus** as a handoff to full chat, and includes a
**Mic** control using the same record-and-transcribe flow as the full composer;
the resulting text is added to the current draft before it is sent.
Grok regenerated/threaded response trees render only the active or most-recent
root-to-leaf branch and disclose when alternate branches were omitted.

Authentication comes from the persistent Cortex Browser partition. Grok now
preflights that browser session before its first list read, so a definitively
signed-out popup shows the sign-in card immediately instead of waiting for a
failed history request. Grok readiness races on the hidden transport page are
retried automatically, and a successful Grok sign-in from the popup's CTA
silently resumes the failed list/read path without making **Retry** part of the
happy path. A hidden-page transport failure exposes **Reconnect**, which
rebuilds the background Grok page before rereading history; ambiguous send
failures still restore the draft and never auto-replay a message. Plain
`bun run dev` returns `WEB_HISTORY_DESKTOP_REQUIRED` because cookies remain
owned by Electron. Private-protocol shape changes fail visibly as
`WEB_HISTORY_PROTOCOL_CHANGED` instead of producing a misleading empty history;
upstream throttling is kept distinct as `WEB_HISTORY_RATE_LIMITED`. Grok may
also apply provider-side anti-bot protection to private writes; Cortex reports
that as `GROK_WEB_ANTIBOT` instead of treating a signed-in session as logged out.

The renderer sends through the normalized app POST API; cookies and transient
provider tokens remain in Electron. Gemini constructs the bounded text-only
request from its authenticated bootstrap values and the selected conversation's
canonical parent IDs, then posts it through Electron's session to the fixed
private endpoint. It does not create or drive a Gemini browser page. Grok uses
its fixed same-origin streaming response endpoint. Both paths reread the provider-owned
transcript and replace the optimistic row only after confirming the matching
user turn and a non-empty assistant reply. Sends are text-only, serialized per
conversation, and have no provider-cancel/Stop contract. After a failed or
timed-out send, Cortex rereads the canonical transcript. An exact new user turn
proves acceptance; every unconfirmed result keeps the composer gated behind
**Reconcile** because a provider turn can appear late or normalize visible text.
The canonical transcript stays visible, and the user can explicitly choose
**Use draft** or **Mark sent** when automatic matching cannot decide safely. The
same per-conversation gate also prevents its side chat from sending while a
full-chat recovery remains unresolved.

