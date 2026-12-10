## Browser state semantics

The native internal browser persists session cookies/storage so OAuth and
extension use survive navigation/restart. “Clear Data” is intentionally broad:
it closes pages and clears selected context/diagnostics plus Chromium cookies,
sessions, storage, cache, auth/code caches, resolver, and shared dictionary data
when Electron exposes those methods.

Gemini and Grok.com conversations reuse this same partition. Electron sends
fixed list/read/send provider requests with its session cookies and returns only minimized IDs,
titles, timestamps, roles, visible text, and warning flags; cookie headers,
Gemini bootstrap anti-CSRF/build/session values, and unused signed asset
metadata do not cross into Next or renderer state. Clearing browser data
therefore also signs these conversation sources out. Gemini sends are constructed
inside Electron from transient bootstrap values and canonical conversation
parent IDs; they do not open a provider page, and those private values are
neither persisted nor returned. Grok's conversation
requests run in a fixed isolated world to inherit its top-level
cookie context; their raw request/response events are excluded from retained
browser diagnostics before provider normalization.
The Gemini/Grok.com side-chat list, selected transcript, draft, in-flight status,
bounded opened-body search index, and any unconfirmed-send reconciliation record
are renderer memory only. The search index keeps at most 40 opened
conversations and 20 KB of normalized text per conversation so Gemini/Grok
recent-window search can match bodies already opened during the current renderer
session. The cross-provider side-chat selector persists only its chosen side
chat per local provider in `cortex.sideChatByProvider`; opening a side chat still
refreshes its list, so the state is not a persisted or account-independent
history cache.
An ambiguous failed send keeps its restored draft disabled until canonical
readback proves acceptance or the user explicitly chooses whether to reuse or
clear it. Grok may create a background
partition-sharing page for one existing-thread send; that page is closed and
removed after the request on success or failure. Separate from that transient
send page, Grok now keeps one hidden partition-sharing transport page warm for
list/read history, resets it on explicit **Reconnect**, and drops it with the
rest of the Browser partition when browser data is cleared.
The `ELECTRON_WEB_CONVERSATION_TOKEN` bridge credential is random per launch,
environment-only, and never persisted as Cortex state.

Saved browser action recordings and global desktop action macros are unrelated
formats in different stores:

- browser recording: page URLs/elements/viewports for `WebContentsView` replay;
- desktop macro: OS input steps using absolute screen coordinates.

Do not mix their APIs or persistence.

