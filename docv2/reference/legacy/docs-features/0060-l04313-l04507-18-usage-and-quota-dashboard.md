## 18. Usage and quota dashboard

The usage subsystem scans local Claude, Codex, Meta Model API, and Antigravity
transcript logs. It normalizes input/output/cache-read/cache-write buckets,
deduplicates provider events, prices known models at the current table, and
preserves unpriced token counts instead of reporting false zero cost. Meta's
isolated rollouts are counted as Meta—not Codex—and do not feed Codex
subscription quota strips. Muse Spark 1.3, 1.2 and 1.1 are priced at $1.25 input,
$0.15 cached input, and $4.25 output per million tokens; Muse Spark 1.3 and 1.2
Contributor is priced at $0.10, $0.002, and $0.20 respectively. GPT-6.1 Sol
uses its current Standard short/long-context input, cached-input, cache-write and
output rates, including the 272K prompt threshold. Claude Haiku 5.5 uses its
separate rates at and below 100K prompt tokens versus above 100K. Cost
multiplication and aggregation stay decimal-exact with BigNumber and convert to
the numeric API shape only at the response boundary.
In an active local chat, the agent can call `cortex.session_usage` to read only
that session's transcript with the same scanners and pricing rules. It reports
session totals, per-model totals, the latest completed assistant usage record,
and context-window fill when the engine provides it. Local LLM, Grok and Kimi
return an explicit unsupported reason. The current reply may not yet have a
usage record; Claude subagents are excluded as in the dashboard. USD values
are API-equivalent estimates at current list prices, not subscription charges.
The same MCP exposes `usage_summary`, `usage_sessions`, and `quota_status` for
bounded account-local dashboard reads. They accept no transcript path or
credential; quota keeps the dashboard's live/fallback/stale semantics.

The UI includes:

- date presets/custom range;
- group-by project/provider/model;
- USD or token metric;
- bubble or daily/cumulative line chart;
- total cost/tokens/sessions/projects;
- quota strips/reset timers; and
- sortable breakdown with session drill-down.

Positive estimated costs below one cent show up to five decimal places in the
Usage view, so small priced model rows remain distinguishable from unpriced rows.

The scan cache is persisted and keyed by file mtime/size and parser version.
Summary and session reads share one background scan per state root. Dashboard
quota reads only the last published snapshot for Codex local fallback; it never
starts or refreshes a transcript scan. Transcript reads
stream asynchronously, including Codex zstd archives; cache reads/writes do not
perform whole-file synchronous I/O. Cold loads immediately expose scan progress,
and cached results remain visible during revalidation. Summary/filter results
are memoized per index. Statistics and each provider quota have separate request,
cancellation and polling lifecycles: a slow or failed provider leaves the Burn
totals/charts and other quota cards unchanged. Closing the view cancels both
lifecycles; changing a range or grouping cancels and reloads summary only.

Codex and Claude prefer live quota sources with short caches, falling back to
local transcript data. Codex reads `account/rateLimits/read` through a shared,
idle-closed `codex app-server` (as the Codex desktop app does, so the CLI renews
an expired ChatGPT login), then the usage endpoint with the stored token, then
the newer of the last live reading and the transcript snapshot. Running turns
keep both providers current without extra requests: the Claude CLI's
`rate_limit_event` (both windows from the turn's response headers) and Codex
app-server `account/rateLimits/updated` notifications are merged into the live
cache for up to five seconds (the headers predate that call's own usage, so the
first read after a turn fetches the final value), only for Cortex's own Claude
login and the default Codex account (never Meta, ChatGPT Web routing or
isolated homes). Every cache, the Burn view and the
composer re-read about a second after the earliest reported window reset instead
of serving the previous window until the next poll; a window already past its
reset is drawn as reset while the new reading arrives. Burn stays mounted while
closed, so every opening restarts its countdown clock and clears the previous
opening's limits: each provider block shows a loading skeleton until its first
reading arrives. A reset further away than its window is long (for example a 5 h
window "resetting" in days) is rejected by every parser and never rendered as a
countdown. The composer footer shows loading, not old percentages, while an
outdated reading (older than 90 s, or past a reset) waits for its next read. Claude subscription quota reads the active scoped
Keychain credential or the CLI's protected `.credentials.json` on macOS,
Linux and Windows. On 401 it adopts a credential another CLI process rotated
and retries once. It never renews the grant itself: `claude auth login`,
including its headless refresh-token exchange, logs the account out before it
stores the new grant, so a failed or racing exchange signed users out (seen
after an app update restart, when the stored access token had expired). An
unrotated rejection is classified by `claude auth status`: still signed in
means the quota read is temporarily unavailable until the CLI refreshes the
token on its next model request. For that signed-in, stored-grant case with a
live refresh token, Cortex asks the CLI to renew itself: one minimal, tool-less,
unsaved Haiku turn (`claude -p ok --model haiku --max-turns 1
--no-session-persistence --tools ""`, about $0.0006), single-flight and at most
once per ten minutes, then re-reads the credential and retries the usage read
once. It never runs for a signed-out account, an environment token, or an
expired refresh token, and a refresh that changes nothing is not retried; only an explicit signed-out status (or a
rejected static environment token) asks the user to sign in. API/gateway auth
has no subscription quota. Temporary provider/transport failures preserve the
last measured percentages and observation time. Burn and the compact quota
footer omit the Live/Outdated badges; observation/source details remain in
tooltips or the quota detail popover. Stale data is still excluded from live
quota-switch recommendations.
Burn shows `Sign in again to refresh limits` only for a confirmed sign-out instead
of treating an unavailable quota read as a complete sign-out. Antigravity reads
the native `agy -p /usage --output-format json` command without a model turn.
Burn displays each reported model group (for example Gemini and Claude/GPT)
with its measured five-hour/weekly remaining percentage and reset time. A failed
read keeps the last measured groups and their observation time; without a measurement,
remaining is unavailable. Local transcript token estimates never imply a
subscription limit or `100% left`. A Claude or Antigravity provider whose CLI is not installed (no
executable at the resolved path; Claude is only hidden when no live reading exists
either) is hidden from the strip entirely: the quota response marks it
`unavailable` + `notInstalled`. An installed provider with no live measurement
draws no bars and shows the specific
reason as text: Claude says it is not signed in (confirmed through
`claude auth status`) or that its login needs renewal; Antigravity says it is
not signed in when the CLI output indicates an auth failure. Claude and
Antigravity never fall back to rolling local-token rows or estimates: each window is
one measured remaining bar or nothing. All providers use the same remaining-bar
colors: green normally, warning at 30% remaining and danger at 10%.
Prices are current, not historical-at-time-of-use.
Local and Grok usage are not included.

Typed Claude and Codex turns also recover from subscription usage exhaustion.
When either provider returns its terminal plan-limit wording, Cortex confirms
the reset against the authenticated live quota endpoint, keeps the active task
open, shows the reset time, and retries automatically after a five-second
settling margin. The waiting card includes an enabled-by-default auto-continue
checkbox; clearing it cancels the active wait through the same Stop path and no
retry is started. Switching away and reopening the session restores the card,
checkbox, reset time, and Stop binding from process-owned live turn state; it is
not inferred from transcript text. If the stopped attempt had already streamed
text, thinking, or a tool, the retry resumes the same provider session with a continuation prompt
instead of replaying the original instruction and risking duplicate side
effects. Stop remains available while Cortex is waiting. Transient HTTP 429s,
API-key spend limits, other providers, and failures without a trustworthy future
reset time remain normal terminal errors. The wait is process-scoped; quitting
Cortex cancels it rather than persisting an unattended future turn.

Codex labels each quota window by its reported duration, rather than assuming
primary means five hours. Plus can show five-hour and weekly limits; Pro 5x/20x
accounts with a weekly-only general bucket show only that weekly bar. Separate
Spark five-hour/weekly limits are read from `additional_rate_limits` and kept
separate in local snapshots too. Missing windows/percentages are not treated as
zero usage. Bar fill matches the displayed remaining percentage, and local
fallbacks identify their source and observation time. Quota refreshes every 30
seconds while the dashboard is open; failed reads are briefly cached as well.

The main workspace and regular chat popup show a compact quota footer below
the message input for Claude, Codex and Meta subscription once the selected model is known. The
footer shows account-wide remaining percentages for each reported window;
narrow composers retain the window with the least remaining percentage. Its
popover shows reset times, observation time and the shared-account scope.
Spark selects its separate bucket; missing Spark limits never fall back to the
general Codex bucket. ChatGPT Web models and other providers do not show this
footer. Meta hides it when no subscription quota windows are available, including
API-key mode. Session context usage is a compact circular progress immediately
beside quota. Token counts and percentage appear only in its hover/focus tooltip;
when native compression is available, clicking the circle runs that existing action.

The footer and keyboard hint are translated in English, Vietnamese and French.
Remaining quota at or below 30% is warning-colored and at or below 10% uses the
danger color. Missing data is unavailable, never a fabricated percentage. A
failed read retains visibly outdated values; an expired reset also waits for
provider readback instead of assuming replenishment. Quota does not disable Send.
Polling uses a lightweight live-only endpoint that never scans transcripts.
Visible, online composers share one request/timer per provider per renderer,
poll every 30 seconds after completion, back off to at most 120 seconds on
failure, and unsubscribe/abort when hidden, offline or unmounted. Popover opens
and turn completion request revalidation while respecting the same cache TTL.
The Electron HUD does not opt into this footer.

When a fresh quota window for the selected Claude, Codex (including its separate
Spark bucket), or Meta subscription model has at most 10% remaining, the main
and popup chat composers can show a small provider suggestion above the input.
It prefers another provider only after its existing status route confirms
sign-in/readiness. If no alternative is connected, the same banner instead
offers installed, login-capable providers and a one-click **Log in** action;
the provider's real CLI login starts immediately and its authorization URL opens
in the Cortex Browser where embedded sign-in is supported (the existing platform
auth safety fallback still applies). Device codes or manual authorization fields remain in the
compact login card below the banner when a provider needs them. Missing CLI,
paid-plan requirements, disabled Meta and Meta API-key-only setup are excluded;
Local has no account sign-in and is not suggested. A known fresh low quota on an
already connected alternative also excludes it. Missing alternative quota does
not invent a percentage or negate independently confirmed sign-in. No banner is
shown on stale/failed/reset-pending quota or for ChatGPT Web models.
For connected alternatives, the banner includes a destination dropdown and
**Switch** button. It defaults
to an eligible signed-in provider and keeps a valid user selection for the
current conversation. Switching is enabled only for an idle saved conversation;
running/externally observed/loading sources remain disabled. A click rechecks
target sign-in/quota and the source's Cortex turn runtime, reads the exact source
session's canonical cwd, and uses the existing Continue workflow to attach the
full JSONL transcript and continuation prompt to a new target-provider draft.
The user presses Send to start that draft; no turn is auto-started. Preparation
errors retain the source and show a translated error, duplicate clicks are
fenced, and navigation aborts obsolete preparation. No fork or Git operation is
performed. In a regular popup, a bound native request prepares the draft in the
main workspace; success focuses it and closes only the originating popup.
Older preloads without that continuation bridge keep the action unavailable.
Dismissing the banner lasts for that provider/model/reset window in the mounted
composer. Healthy quotas do not trigger alternative status probes.

