@echo off
rem Launch the Cortex web UI (Next.js dev server) on http://localhost:3000
cd /d "%~dp0"

set "PATH=%USERPROFILE%\.bun\bin;%PATH%"

if not exist node_modules (
  echo Installing dependencies...
  call bun install
)

call bun run dev
