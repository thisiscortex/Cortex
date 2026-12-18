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

