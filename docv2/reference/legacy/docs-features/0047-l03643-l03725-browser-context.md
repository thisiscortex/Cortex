### Browser context

Selected elements contain sanitized tag/text/attributes/selector/rectangle/page
metadata. The composer can attach a formatted context summary to the next agent
turn. Context and diagnostics are bounded and remain until removed/cleared.
Desktop workbench pages, selection, context, unsaved recordings and diagnostics
are scoped to the exact Browser owner, so switching sessions cannot attach or
paint another session's retained page state. Saved recordings and history stay
profile-wide by explicit design. Browser MCP authority uses the exact
provider-qualified workbench owner; equal session IDs from different providers
cannot share pages. Draft Browser pages and terminal PTYs adopt the durable
owner after the first successful turn.
Whole-page visible text is a separate bounded, redacted readback. Element
queries return at most 100 document-ordered descriptors with accessible-name,
role, geometry, state, and per-page ephemeral refs; they never return input
values. Refs are re-resolved against current layout immediately before real
input dispatch, invalidate on full and in-page navigation, and fail with 409
when stale, detached, hidden, or covered. Exactly one ref, CSS selector, or
coordinate mode is accepted per targeted action. Malformed target or scroll
payloads fail clearly rather than being coerced to a top-left click or
zero-distance scroll. Next validates the same contract before proxying, and the
native engine caps type input at 2,000 characters.

`wait-for` and optional click/navigate `settle` objects accept exactly one of a
selector, text, URL substring, load, or network-idle condition. Timeouts are
capped at 10 seconds and return `matched: false` as an observation rather than
an error. File upload remains manual: agent upload and file drag-and-drop are
not enabled until a separate host security gate is chosen.

Agents can inject JavaScript or CSS into the desktop browser with the Cortex MCP
`browser_inject` tool (`electron/internal-browser-injection.js`): a one-shot
`run` that returns a JSON value, or a persistent `register`/`register_css` that
keeps a script or stylesheet applied to every matching http(s) page — across
reloads, navigations and newly opened tabs or popups — until the agent removes
it, it expires (12 hours by default, 24 hours at most), or Cortex quits.
Background provider pages, extension/wallet pages and iframes never receive
agent code. Every run and registration shows the user the full script, its URL
pattern and lifetime in a mandatory Allow/Deny card, even in Full mode; this is
the boundary that keeps raw page scripting from silently bypassing the redacted
DOM tools. The tool does not need the Chrome DevTools add-on, and the web-only
fallback reports that it requires the desktop browser. Delegated voice executors
carry the same host approval authority as typed turns, so they also receive this
tool and approved workspace uploads; the speech-only relay receives neither.

A registered script can also call back into its chat through the session
bridge (`bridge` option): it asks with `cortex.ask(...)`, Cortex resumes that
same session with the user-approved prompt template plus the page's data (and an
optional host-taken screenshot), and the script receives the answer, which is
validated against an approved JSON schema when one is given, so it can act on it.
Typical uses are replying to new comments on a post, or taking a chart snapshot
every few minutes and asking whether to buy, sell or hold. Bridge turns queue
behind the user's own turns, run in Ask mode with every tool approval denied, and are rate-limited per
registration.

The `session-tools` guide handles “check session [session_id]” and Vietnamese
requests to inspect a local session. The agent may ask which provider or search
provider catalogs, then read the exact transcript through the conversation MCP.
Runtime-resolved roots cover all seven local engines; permitted filesystem reads
are a bounded fallback. Checking does not resume or modify a session, and
ambiguous IDs or incomplete coverage must be reported.

Before a local-agent send, Cortex supplies a compact capability index plus the
non-negotiable surface rules. Detailed browser/action-macro instructions are
read only when that capability is needed. If the user's text explicitly asks to
open,
navigate, visit, or access the internal browser and contains an identifiable URL
or target, the composer may clear stale selected context, navigate the browser
before starting the provider turn, and attach the resulting page/title as hidden
runtime memory. Failure to infer or navigate a target does not block the turn.
This automatic navigation is the Cortex side panel, not a browser owned by the
provider runtime. A successful realtime-voice navigation emits a renderer event
that opens the Browser dock immediately. If navigation began while the dock was
closed, Electron promotes the already-loaded native view when the dock becomes
visible so the page is not left running only in the background.
Current Cortex guidance explicitly supersedes conflicting instructions retained
inside older resumed transcripts: reaching or opening a page is setup, not task
completion. After typed or realtime pre-navigation, the durable executor must
continue reading, inspecting, or interacting through the Cortex browser until
every part of the current request is satisfied.
For model-driven work, the first-party `cortex` MCP is the preferred browser
transport across all seven local engines. HTTP calls remain a compatibility
fallback; Builder continues to use only its separate `cortex_builder` MCP.

