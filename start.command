#!/bin/bash
# Launch the Cortex web UI (Next.js dev server) on http://localhost:3000
cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  echo "Installing dependencies…"
  bun install
fi

bun run dev
