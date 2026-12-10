#!/usr/bin/env bash
set -u
ROOT="${HL_BOT_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DOPAMINE_TRADING_SKILL_ROOT="${DOPAMINE_TRADING_SKILL_ROOT:-$(cd "$ROOT/../.." && pwd)}"
export DOPAMINE_TRADING_SKILL_ROOT
if [ "${HL_BOT_ALLOW_DIRECT_LOOP:-0}" != "1" ] && [ -f "$DOPAMINE_TRADING_SKILL_ROOT/scripts/hl-bot.js" ]; then
  echo "Refusing direct hl_bot loop. Use: cd \"$DOPAMINE_TRADING_SKILL_ROOT\" && DOPAMINE_HL_BOT_ENABLED=1 npm run hl-bot -- loop"
  exit 2
fi
cd "$ROOT"
mkdir -p run logs
PYTHON_BIN="${HL_BOT_PYTHON:-$ROOT/.venv/bin/python}"
if [ ! -x "$PYTHON_BIN" ]; then PYTHON_BIN="${PYTHON:-python3}"; fi
PIDFILE="$ROOT/run/hl_bot_loop.pid"
if [ -s "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "hl_bot loop already running pid=$(cat "$PIDFILE")"
  exit 0
fi
(
  echo $BASHPID > "$PIDFILE"
  while true; do
    date -u '+%Y-%m-%dT%H:%M:%SZ LOOP_TICK'
    if [ -f STOP ]; then
      echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') STOP_FILE_PRESENT loop idle"
      sleep 60
      continue
    fi
    # Refresh symbols roughly daily.
    if [ ! -f config/symbol_list.json ] || [ $(( $(date +%s) - $(stat -c %Y config/symbol_list.json 2>/dev/null || echo 0) )) -gt 82800 ]; then
      "$PYTHON_BIN" scripts/refresh_symbols.py || true
    fi
    timeout 900 node scripts/mcp_snapshot_capture.mjs || echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') SNAPSHOT_TIMEOUT_OR_ERROR rc=$?"
    "$PYTHON_BIN" scripts/hl_bot_once.py || true
    "$PYTHON_BIN" scripts/fib_hl_scanner.py || true
    wakeup_fast=0
    if [ -f state/st_flip_wakeup.json ]; then
      wakeup_age=$(( $(date +%s) - $(stat -c %Y state/st_flip_wakeup.json 2>/dev/null || echo 0) ))
      # A fresh 2H SuperTrend flip keeps the scanner on the 300s cadence even
      # without open local positions, matching the live-spec wakeup rule.
      if [ "$wakeup_age" -le 7200 ]; then wakeup_fast=1; fi
    fi
    if compgen -G "state/state_*.json" > /dev/null || [ "$wakeup_fast" -eq 1 ]; then
      sleep 300
    else
      sleep 900
    fi
  done
) >> "$ROOT/logs/scan-loop.log" 2>&1 &
echo $! > "$PIDFILE"
echo "started hl_bot loop pid=$(cat "$PIDFILE")"
