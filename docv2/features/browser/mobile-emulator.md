# Mobile Emulator

The pane selects and controls macOS iOS/CoreSimulator or Android AVD backends,
streams frames and exposes turn-scoped agent/build/run tools. Platform support,
build authority and packaging are separate gates.

Owners: `components/{mobile,ios,android}-emulator/`, matching `lib/` and API
routes, Electron simulator/emulator modules, native helpers and Cortex MCP tools.

Never infer Windows Android support from macOS fixtures, or Windows ARM64 from
x64. Build/run mutations require their reviewed capability/approval path.

Verify: iOS verifiers, `bun run verify:android-emulator`, Cortex MCP,
typecheck/build, real macOS backend switching and physical Windows x64 proof.
