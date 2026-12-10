### Gemini and Grok.com

These are remote sources surfaced through the shared floating side-chat selector
in the main chat stage; neither implements `Engine`, and the existing
`EngineKind` union does not change. The selector remembers one side-chat choice
per local provider, but Gemini/Grok.com auth and availability stay independent
of that provider selection. The side chats list and refresh provider history,
open existing threads, send text with canonical readback, and can hand a thread
to the full chat view; they intentionally expose no new-chat or Stop action.
Their composer uses the Cortex Browser session and is not gated by installation
or login state from the associated local Antigravity or Grok CLI.
`lib/web-conversation-bridge.ts` sends only fixed Gemini/Grok web-conversation
operations to an authenticated Electron action: normalized `list`/`read`/`send`
plus Grok-only `auth-status`, `warm`, and `reconnect` control calls. `electron/web-conversation-main.js`
uses the fixed `persist:cortex-internal-browser-native` session and hardcoded
first-party hosts. Gemini reads through `Session.fetch` with credentials
included. Grok reads through a fixed fetch expression in an isolated world on
a hidden `grok.com` transport page in that same session; signed-in packaged-runtime probes showed
that Grok's page request was authenticated while both `Session.fetch` and
cookie-enabled `net.request` omitted its top-level cookie context. The isolated
path accepts only the list, response-tree, batch-load, and existing-thread send
endpoints, caps request/response bodies,
and suppresses those private responses from browser diagnostic capture.

Gemini currently bootstraps its anti-CSRF/build/session values from `/app`, then
uses the `MaZiqc` list and `hNvQHb` read RPCs. Grok.com lists conversations,
fetches response-node IDs, and loads response bodies in batches of 50. The
Electron minimizes those provider shapes to IDs, titles, timestamps, roles,
visible text, and bounded unsupported-content flags before they cross the
loopback bridge. TypeScript adapters validate and convert that shape into
`WebConversationSummary` and `ChatMessage`; responses remain chronological,
duplicate list entries are removed, Grok response trees are reduced to one
explicitly active or most-recent root-to-leaf path, and unknown content produces a visible
warning even when it accompanies visible text. Imported user rows pass through
the shared browser-memory stripping boundary. Bootstrap values, cookies, and
unused signed asset metadata never enter
a route response, renderer prop, diagnostic log, or fixture.
Signed asset URLs embedded in provider text fields are reduced to a visible
omission marker while ordinary links remain intact. Grok-only card/search
markup is likewise replaced by a visible omission marker instead of being
shown as raw provider tags.

The Antigravity CLI sign-in card is a separate OAuth flow owned by `agy`; a
Google session in the Browser partition can authenticate Gemini web history but
does not make the CLI status route report `loggedIn: true`. Source-specific web
login actions are restricted to Gemini/Google or Grok hosts so a stale page from
one provider cannot be reused as the other provider's login target.
For Grok specifically, the renderer asks Electron for a cookie-presence
preflight before the first list/read request; `false` means the session is
definitively missing, while `true` or `null` continue into the ordinary read
path. That preflight returns only the boolean/null result and never exposes
cookie names, values, or expiry to Next or renderer state.

For sends, the public Next route accepts only a text `message` and delegates to
Electron. Gemini builds the text-only form from the authenticated `/app`
bootstrap and the newest canonical turn/choice IDs, then sends it directly with
`Session.fetch` to the allowlisted `StreamGenerate` private endpoint. No Gemini
page, tab, DOM input, or browser-request interception participates in sending. Grok posts
a fixed body to `/rest/app-chat/conversations/[id]/responses` in the isolated
same-origin page. Grok's list/read/send transport may create a background-only
partition-sharing page, but that helper is excluded from the visible Browser
tab list and can never become the active fallback page. Each source then rereads its canonical conversation, confirms
the new matching user turn and assistant reply, and returns only the minimized
normalized transcript. One send per source/conversation is allowed at a time.
Grok list/read requests also perform bounded readiness retries on 401/403
responses before surfacing an error. A definitive logged-out state becomes
`GROK_WEB_LOGIN_REQUIRED`; an authenticated but not-yet-ready transport becomes
`GROK_WEB_NOT_READY`; renderer-side silent retry hides the common warm-up race.

The two collection routes are GET-only; each conversation detail route supports
GET and a bounded text-only POST that returns one NDJSON `done` event containing
the canonical normalized conversation.
Authentication errors are source-specific; missing Electron returns
`WEB_HISTORY_DESKTOP_REQUIRED`, upstream throttling returns
`WEB_HISTORY_RATE_LIMITED`, transient provider failures return
`WEB_HISTORY_UPSTREAM_ERROR`, and unrecognized private-protocol shapes return
`WEB_HISTORY_PROTOCOL_CHANGED`. Grok's provider-side anti-bot rejection is
reported as `GROK_WEB_ANTIBOT`, distinct from an expired login, and its hidden
transport warm-up race is reported as `GROK_WEB_NOT_READY` instead of pushing a
signed-in user through the login copy. There is deliberately no web fallback or raw
cookie extraction. Declared and streamed bodies are capped at 32 MiB before
full allocation; list/transcript node limits fail with
`WEB_HISTORY_RESPONSE_TOO_LARGE` rather than returning a partial conversation.
Send messages are capped at 64 KiB. A timeout or unconfirmed canonical reread
returns a reconciliation gate because the provider may have accepted the turn
even when Cortex cannot prove completion. An exact new matching turn proves
acceptance; all other results remain gated for another explicit reread or the
user’s informed **Use draft**/**Mark sent** decision. This includes an unchanged
first reread because a timed-out provider turn may become visible later.

