# Computer control

Computer Control is a per-session opt-in MCP backed by Electron/native control.
The host signs provider/session identity; tool schemas, native policy, OS
permissions and approvals independently gate capture and mutation.

Chat HUD may expose a narrower CuaDriver mutation set. Captured screen/AX text
is untrusted and never becomes authority. Only verified fresh state supports a
completion claim.

Owners: `lib/computer-control*.ts`, `electron/computer-control-main.js`,
`scripts/computer-mcp/`, Computer Use components and MCP wiring in each engine.

Verify: Computer MCP self-test, Stop, policy/permission checks, macro HUD smoke
where relevant and real platform capture/action proof.

## macOS shortcuts in the classic bridge

Classic `press_key` and `hold_key` (including macro replay) post physical
macOS virtual keys via `electron/mac-keyboard.js` and the separately compiled
`mac-keyboard.node`. The mapping follows ANSI key positions. Free text uses
the existing Unicode string path. Input methods such as Vietnamese Telex can
lack a Unicode layout table, which makes libnut's character lookup unsafe in
Electron's main process. A missing native module or denied Accessibility must
return a tool error without falling back to libnut key transitions. The
targeted CUA path and Windows keyboard provider are unchanged.

## macOS permission popup

Starting Jarvis voice (main composer or Chat HUD) calls `permission-flow:ensure`;
the window opens only while Accessibility or Screen Recording is missing, and the
call starts regardless.

`electron/permission-flow-main.js` asks for Accessibility and Screen Recording.
A "Cortex works with macOS" window lists both; choosing one opens its System
Settings pane and floats a helper from which the user drags the app bundle into
the list (or uses the pane's own switch). Cortex polls the grant every second and
closes the helper once it is visible to the process. Screen Recording usually
applies only after a restart, so packaged builds offer one.

The HUD permission rows, the agent/dive `cua/reveal-permission` route, the first
interactive screen-capture request and the Action macro Accessibility step all
open it. `revealCuaDriverPermission` and the older dialogs remain the fallback.
Input Monitoring still uses its own pane link. In a dev run the dragged bundle is
`Electron.app`, and macOS may attribute the grant to the launching terminal.

Verify: `bun run verify:permission-flow`, then a live drag into both panes on a
packaged build.

## Interrupted driver operations

Provisioning and explicit installation check the mutation lock before waiting.
Recovery requires a matching operation and action, plus a PID probe returning
`ESRCH`. A per-operation claim serializes recovery. The owner is checked again
before marking a pending operation `operation_interrupted` and releasing its
lock. Live, inaccessible and mismatched owners keep their locks. The normal
doctor check can reuse a healthy active driver without downloading it again.

## CuaDriver 0.76.8

Keep the exact SDK dependency, both lockfiles and the five runtime artifacts
in `addons/cua-driver/runtime-descriptor.json` on the same release. The new
descriptor requires its own verified install receipt. Bounded sessions pass
the Cortex-rendered policy through the SDK capability manifest options.

Request `full_output: true` for every window capture. The default response
omits the structured elements that the MCP bridge needs for element tokens.
AX-only reads disable screenshots. For SOM and vision the driver renders a
PNG with `max_dimension: 1280`. The utility process checks the PNG dimensions
and forwards the driver's pixel coordinate space unchanged. The host no
longer launches image conversion processes for these captures.

Pass the same session label on `get_window_state` and subsequent cursor
actions. The driver tracks the last screenshot per session and window.
An AX-only read cannot ground a pixel action. Take a fresh SOM or vision
capture before a coordinate click or drag. Reading a window must never
focus it or enable the agent cursor. Verify unconfirmed input against a
fresh capture. The local wait response carries `waitedMs` at the top level.

Run `verify:cua-driver-live` for the disposable install lifecycle. Run
`verify:cua-driver-tools` and `verify:cua-driver-embedded-live` with
`CORTEX_DATA_DIR` pointing to a verified installation. Check that the latter
actually exercised AX and PNG capture. A skipped capture provides no proof.
Archive extraction workers resolve `tar` and `yauzl` from the packaged
standalone server working directory. Electron's executable/app.asar argument
is not a valid module anchor for those unpacked runtime dependencies. Packaging
must copy `yauzl` and its dependency chain because eval-worker imports are not
visible to Next's static file tracer.

### Service timings on macOS arm64

On 2026-12-18 two fresh hosts per version each ran six sequential rounds on
the same Cortex Development window. The order was new, old, old, new.
Mean milliseconds per call include first reads and exclude host startup,
the MCP bridge's 15-second app cache and provider time.

| Operation | 0.19.3 | 0.76.8 |
| --- | ---: | ---: |
| List apps | 956.7 | 51.9 |
| List windows | 19.2 | 212.9 |
| AX capture | 281.9 | 54.3 |
| SOM capture | 578.8 | 225.5 |
| Total per round | 1836.6 | 544.6 |

The first window enumeration took 1.01–1.08 s on 0.76.8. Warm median
was 45.6 ms. Both drivers returned actionable tokens and 1280 px images,
but the new tree had 104 elements versus 227 on the old driver. These
measurements describe service time for this workload. They do not establish
equivalent tree coverage or end-to-end agent latency.

### Interactive path on macOS

The MCP default for `list_windows` requests on-screen windows. An empty
default result retries across Spaces once. Use `onScreenOnly=false` for a
missing window or specify a known `pid` to search that process across Spaces.
Window discovery and captures are uncached. Only app discovery has a TTL.

A mutation may request one same-window `observe` read through the ordinary
capture policy. After a macOS scroll only, the attached read waits 180 ms
for scroll-end updates. Inspect that evidence before requesting another frame.
Prefer AX for controls, SOM or vision for coordinates. Failed reads and
AX-only captures invalidate pixel grounding. Read success does not confirm
the mutation and a failed read must never trigger automatic replay.

The embedded macOS driver can fall back to window-scoped screencapture
after its 3 s ScreenCaptureKit deadline. The image MCP request has a 6.5 s
budget. If it expires, read AX or obtain a new image. For large macOS
pixel wheel actions, five 120 px steps map to one 600 px step only when
the distance divides exactly. Semantic scroll keeps its original units.

Two fresh hosts per configuration ran ten rounds each against disposable
TextEdit and Chrome windows on macOS arm64. The bridge and service used a
local transport shim with real driver calls. Mean milliseconds include
cold calls and app cache hits, excluding host startup and model time.

| Operation | 0.19.3 | 0.76.8 all Spaces | 0.76.8 on screen |
| --- | ---: | ---: | ---: |
| List windows | 18.4 | 121.1 | 6.6 |
| Warm median list windows | 16.5 | 41.4 | 5.7 |
| List apps + windows + both AX reads | 1074.7 | 213.4 | 111.5 |

Discovery scopes differ (126–129, 30 and 15 windows respectively). The old
driver also exposed more AX nodes. Do not extrapolate these timings to
all-Spaces queries or total provider response time.

### Chat HUD batches

When the HUD advertises `batch`, send one `pid`, one `windowId` and 1–10
ordered `actions`. For example, after inspecting a form field, send
`{"action":"batch","pid":42,"windowId":7,"actions":[{"action":"type","element":5,"text":"Sample"},{"action":"key","keyCombo":"Tab"}],"observe":"ax"}`.
Use actual IDs from discovery and the latest snapshot. Only step one
can use image coordinates. End a batch where the next decision depends on
new UI state. An optional final `observe` returns one fresh read.

The HUD MCP child validates the complete sequence before dispatch. Each
step follows the single-action path through the Stop and takeover guard,
rate limit, redacted audit, provider policy, authenticated Electron bridge
and native focus verification. Calls in this child run sequentially.
An error or escalation stops the sequence. Stop and cancellation prevent
the next step. Input already sent to the OS may finish. The result lists
step verdicts and the first failed step (one-based). Inspect fresh state
before continuing. There is no rollback or automatic retry.

### Live Codex timings on macOS arm64

Cortex Development ran these checks on December 18–19, 2026 with CuaDriver
0.76.8 and Codex (`gpt-6.3-astra`). Times below come from the persisted
tool and turn events. They cover different workloads from the service
benchmarks above.

**Observation and scrolling.** Two similar Chrome and TextEdit runs
used 35 and 13 MCP calls respectively. With an observation attached to
each mutation, summed tool time fell from 19.840 to 13.181 s. The complete
turns lasted 63.759 and 63.139 s. The sequences differed, so these runs
show why fewer calls alone do not predict the duration of a whole turn.

For Chrome scroll amounts +50 and −50, the original two calls averaged
2.434 s each without the follow-up image. The optimized calls with an
attached image averaged 1.246 s but captured the status strip too early.
With 180 ms of settling, the mean was 1.523 s and the attached images
showed the expected scroll positions 0 → 836 → 0. In a separate recovery
probe, a previously stalled image path returned its first frame in 3.378 s
with the macOS fallback enabled. The next frame took 0.308 s.

**Sequential versus batch.** Each round started with a fresh Chrome
window image. The agent clicked the same field, pressed Cmd+A, typed a
unique seven-character value and pressed Tab. Sequential rounds used one
model decision and AX read per action. Batch rounds used one MCP call
with one final AX read. Both AX evidence and the page change events
confirmed all four values. No form was submitted.

| Round | Input mode | First click through final AX (s) | Summed action tool time (s) | Including initial vision and decision (s) |
| --- | --- | ---: | ---: | ---: |
| A1 | Sequential | 9.396 | 2.661 | 14.018 |
| B2 | Batch | 2.487 | 2.487 | 6.080 |
| B3 | Batch | 2.453 | 2.453 | 6.058 |
| A4 | Sequential | 9.212 | 2.577 | 11.807 |

Mean click-to-result time fell from 9.304 to 2.470 s (73.5%).
Of the 6.834 s saved, 6.685 s came from eliminating gaps between tool
calls. Summed action tool time fell only 5.7%. Including initial vision,
the means were 12.913 and 6.069 s. The first vision call took 2.303 s
versus 0.280–0.286 s thereafter, skewing that comparison. These are two
samples per mode. Both intervals exclude window discovery and the final
written reply. Tasks requiring intermediate decisions still need separate
observations.

**Batch limits and Stop.** A TextEdit click and two selection keystrokes
took 2.377 s. A click and nine selection keystrokes took 5.900 s and
selected nine characters. An 11-step request was rejected in 9 ms before
dispatch. Disabling Computer Control during a Chrome drag allowed the
in-flight drag to finish and blocked all three following Tab presses.

## Capture and batching

On macOS `screenshot` defaults to JPEG at full pixel size (click coordinates
are unchanged); `format: "png"` restores PNG and `maxWidth` (200-8000) shrinks
the image, so the agent must scale coordinates by the same ratio. The `batch`
tool runs up to 20 steps through the same guard, rate limit, deadline and audit
path as single calls and returns only the last image.

## Latency properties

- The warm stream frame is served only if it was captured after the last
  mutating tool (`frameIsFresh` in `screen-stream-cache.mjs`, 250 ms capture
  lag); right after a click or key press the screenshot is a direct capture
  because the 2 fps publisher frame would still show the old screen.
- Native `drag` defaults to 80 ms press settle, 300 ms travel and 80 ms release
  settle (was 120/500/150); `durationMs` still overrides the travel.
- The audit chain reuses its last hash while the log size is unchanged, and
  rereads the tail when another process has appended.
- Measure with `bun run bench:agent-actions` (synthetic host, real MCP servers)
  and `bun run bench:browser-actions-real -- <bridge-url>` against a running
  Cortex. Model turns dominate end-to-end time, so compare model-turn counts as
  well as tool milliseconds.

