# dev-win.ps1 — Launch Cortex in dev mode on Windows
# Run: powershell -ExecutionPolicy Bypass -File dev-win.ps1
#
# This is a thin wrapper around scripts/electron-dev.js, which is the only
# supported way to start the two development children.
#
# It used to start `bun run dev` and electron.exe as two independent processes.
# That looks equivalent and is not. Electron does not spawn Next in development
# (electron/main.js's startServer() returns early when `isDev`), so the handful
# of values both children must agree on can only come from the launcher:
#
#   ELECTRON_COMPUTER_CONTROL_URL / _TOKEN  the loopback bridge the computer-use
#       MCP child calls. Without them scripts/computer-mcp/cua-bridge.mjs
#       short-circuits every call with `cua_service_unavailable` before it makes
#       a single request -- the exact symptom that looks like a broken driver.
#   CORTEX_CUA_MCP_SECRET  the HMAC secret for session keys. Each process
#       otherwise mints its own, and every key fails as `cua_session_invalid`.
#   CORTEX_DATA_DIR  Electron suffixes its data dir for a dev build while Next
#       does not, so they disagree about where the cua-driver install lives.
#
# scripts/electron-dev.js seeds all of them, is already Windows-aware (bun/npm
# shim resolution, taskkill process-group teardown), and owns readiness and
# shutdown. Delegating keeps one source of truth instead of two launchers that
# drift.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not $env:PORT) { $env:PORT = '3100' }

Write-Host "Starting Cortex dev (Next + Electron) via scripts/electron-dev.js on port $env:PORT..." -ForegroundColor Cyan

Push-Location $root
try {
    node "scripts/electron-dev.js" @args
} finally {
    Pop-Location
}
