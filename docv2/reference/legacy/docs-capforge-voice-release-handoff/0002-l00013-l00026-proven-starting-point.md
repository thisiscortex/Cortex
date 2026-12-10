## Proven starting point

The following `main` commits are pushed and are the source baseline:

| Repository | Commit | Proven locally |
| --- | --- | --- |
| `thisiscortex/Cortex-AI` | `33e4df2476fd09a9c65eb020fedf7e7f8b4a9ed9` | Typecheck, production Next build, CapForge Store/CLI/provider verifiers, browser bridge verifier, App Store card through Computer Use |
| `thisiscortex/cortex-app-capforge` | `1c6c4a176845ff847d1dbef1858054154c61958d` | App-owned shell, renderer r10, MCP bundle, headless activation, persisted-job recovery, playback, word seek, SRT/VTT export through Computer Use |
| `thisiscortex/cortex-voice-runtime` | `103f9b4578293095a7dea3d5e15805ebc76b0317` | Separate STT/TTS source plus macOS 14/15 qualification workflow and local candidate documentation |

On the release machine, fetch and fast-forward each existing checkout, then
confirm `git rev-parse HEAD` matches the table. Preserve any dirty files; do
not stash, reset, or commit unrelated work to make the checkout appear clean.

