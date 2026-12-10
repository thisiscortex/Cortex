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
