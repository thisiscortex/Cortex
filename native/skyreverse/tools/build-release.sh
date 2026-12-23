#!/bin/bash
# Build + Developer-ID-sign skyreverse. ALWAYS use this instead of bare
# `cargo build --release`: an ad-hoc (linker) signature changes identity on
# every build, so macOS re-prompts Screen Recording / Accessibility each
# time. A Developer ID signature keeps the stable
# (com.cortex.skyreverse, 669H94U5Z4) identity, so one user grant lasts
# across all future rebuilds.
set -euo pipefail
cd "$(dirname "$0")/.."
# Needs cargo on PATH (https://rustup.rs).
cargo build --release "$@"
codesign --force \
  --sign "Developer ID Application: CORTEX AG (669H94U5Z4)" \
  --identifier com.cortex.skyreverse \
  --timestamp \
  target/release/skyreverse
codesign -d -v target/release/skyreverse 2>&1 | grep -E "Identifier|TeamIdentifier"
echo "signed: target/release/skyreverse"
