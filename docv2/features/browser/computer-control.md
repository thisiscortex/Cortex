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
