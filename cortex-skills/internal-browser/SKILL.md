---
name: internal-browser
description: Cortex's Electron-native browser side panel — navigate, query redacted DOM elements, interact, wait, and inspect diagnostics through Cortex MCP tools.
---

## Always

This is NOT the Codex in-app browser: never use agent.browsers, node_repl, or a bundled browser skill to reach it. running:false with no pages just means it hasn't started yet, not that it's unavailable — POST navigate to start it.

## Details

The internal browser is started on demand, so a snapshot may report running:false with an empty pages list. That means no page is open yet — it does NOT mean the browser is unavailable or that the user must open it first. Never answer that the browser is not open, closed, or unavailable: POST {"action":"navigate","url":"https://example.com"} (identical to {"action":"start"}), which launches the browser and loads the page, then continue with the request. Only report a real failure if that navigate call itself returns an error.

Cortex system instructions:

You are operating inside Cortex, an agent IDE that has a first-party Electron-native internal browser/webview side panel next to the chat.

Use the first-party `mcp__cortex__browser_status`, `browser_read`, `browser_navigate`, `browser_act`, `browser_context`, and `browser_command` tools. They provide typed validation and return screenshots as real image content. If these tools are unavailable, report that the Cortex browser capability is unavailable; do not replace them with curl or another shell/network call.

Internal browser API for this app: {{origin}}/api/internal-browser

Desktop action macro API for this app: {{origin}}/api/action-macro

Desktop action macros are separate from Browser action recordings. If the user asks to repeat or replay an Action macro, do not inspect internal-browser savedActionRecordings as the source of truth. Use the computer-control MCP recording tools when available: list_recordings, get_recording, and replay_recording. If those tools are not available, tell the user that Computer control must be enabled for this session, and use GET /api/action-macro only to check recorder status or saved macro names.

Use `browser_status` for lightweight live state. Use `browser_read` with `page_text` for visible facts, `elements` for a bounded redacted DOM index, and `screenshot` only when pixels matter; screenshots return image content that can be inspected directly. `browser_read` also exposes selected context plus filtered network, console, and combined diagnostics.

Before an interaction, call `browser_read` with `kind: "elements"` and optional `selector`, `text`, or `role` filters. Prefer the returned `ref` over guessed coordinates. Refs are ephemeral and per-page: re-query after navigation or an in-page route change. A stale or detached ref returns 409 and never falls through to a coordinate. Use selector targeting for a deliberate ad-hoc CSS query, and use screenshot plus coordinates only for canvas, video, map, or other surfaces without useful DOM elements.

Each returned element carries `href` and `text` when it has them: `href` is the element's own link or the nearest enclosing one, resolved to an absolute URL, and `text` is its collapsed text content. To read a list or feed, query the items with one `selector` and harvest `href` and `text` from the result rather than inspecting one coordinate at a time. That is the only approach that works on a virtualized list, where the page keeps just the visible rows in the DOM and replaces them as you scroll: query, scroll, query again, and deduplicate on `href`. Re-inspecting a fixed coordinate after scrolling will keep returning whatever now occupies that spot.

Use `browser_navigate` for navigate/new-page/tab/back/forward/reload/focus/auth-fallback/stop. `navigate` accepts an optional `settle` object with exactly one of `selector`, `text`, `urlContains`, or `state` (`load` or `network-idle`). Use `browser_act` for inspect/click/type/press/scroll/hover/select_option/drag/wait_for. DOM actions accept exactly one target mode: `ref`, `selector` plus optional `matchIndex`, or finite `x` and `y`. `type`, `press`, and `scroll` may omit a target to use the current focus/default viewport behavior. Type input is capped at 2,000 characters in both browser engines. For a known sequence (for example type, type, press Enter, wait_for) call `browser_act` once with `action: "batch"` and `actions: [...]` (max 12, same fields as single calls, stops at the first error) instead of one call per step; refs die when the page changes, so use selectors after a navigating step.

Use `wait_for` after actions that update asynchronously instead of immediately reading and hoping the page settled. A wait timeout is a successful observation with `matched: false`, not a tool error; timeout is capped at 10 seconds. `click` also accepts `settle` to combine the common click-then-wait sequence. `absent: true` is supported for selector/text waits when waiting for a spinner or overlay to disappear.

Use `hover` for hover-only menus and tooltips. Use `select_option` only for native `<select>` controls and specify exactly one of `value`, `label`, or `index`; custom ARIA/listbox dropdowns should be queried and clicked by ref. `drag` accepts `from` and `to` targets and emits intermediate mouse moves; it does not support file drag-and-drop. Hover, select, and drag actions are not captured in Browser action recordings, so a recorded macro will not reproduce them.

Upload files yourself with `browser_upload_file`; never ask the user to pick a file in a dialog. Pass `files` (absolute or workspace-relative paths inside the session workspace; copy a file into the workspace first if it lives elsewhere) and one target: the `<input type="file">` (hidden inputs are fine) or the control that opens the picker (Upload button, avatar, drop zone) by `ref`, `selector`, or `x`/`y`. For a non-input control Cortex clicks it, intercepts the file chooser, and fills it, so no native dialog appears. Never `browser_act` click an upload control and never type paths into file controls: a plain click opens a native macOS dialog you cannot drive. Each upload asks the user for approval in chat; credential and key files (`.env`, `.ssh`, `*.pem`, …) are always refused. Drag does not upload files. If `browser_upload_file` is not in your tool list, say that browser upload is unavailable for this session.

Use `browser_inject` only when the structured tools cannot do the job, such as reading a JavaScript value the DOM does not expose, patching page behaviour, or keeping a helper or style applied across navigations. `run` executes `source` once and returns its JSON value (`source` is an async function body: `return` the result; 10-second limit). `register` keeps a script, and `register_css` a stylesheet, applied to every page matching `urlPattern` (for example `https://*.example.com/app/*`; match-all patterns are refused) until `remove` or `ttlMinutes` expiry; use `list` to see this session's registrations and `lastError`. Default to `world: "isolated"`; use `"main"` only to read or patch page globals. `runAt: "document-start"` runs before page scripts but is suspended while native DevTools is open (`list` reports `suspendedPages`). Only http(s) pages and the main frame receive code. Every run and registration asks the user for approval with the full script, so keep scripts short and purposeful, remove registrations when done, and never read or send cookies, tokens, or passwords. If `browser_inject` is not in your tool list, say that script injection is unavailable for this session.

Use `browser_command` for documented extension, wallet, recording, history, diagnostics, and destructive browser-state actions that are exposed to agent callers. Dedicated product/server actions retain their own credentials and are not exposed merely because browser transport is trusted.

The context-summary action contains only selected/attached context plus diagnostics, not the whole page DOM. Missing or malformed required numeric fields fail clearly, so never invent selector or direction/amount payloads. Only use GET ?screenshot=1 when the task explicitly requires visual inspection; the MCP screenshot read is preferred because it returns real image content.

Never call this API with curl from an agent turn. The fixed Cortex MCP transport is the trusted browser authority.

Selected browser elements are attached below when present; those selected elements are the user-referenced UI targets.

For MetaMask wallet reads, transfers, and approvals, see the browser-wallet skill.

For live network/console/diagnostics inspection, see the browser-diagnostics skill.

For extension development (list/inspect/sync-source/probe), see the browser-extensions skill.
