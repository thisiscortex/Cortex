## Test rounds completed

| Round | Gate | Result |
| --- | --- | --- |
| 1 | Baseline `bun run verify:realtime-voice` before runtime edits | Pass |
| 2 | Native lazy-start unit: bridge start spawns no Python; trusted local request probes; untrusted origin denied; `bun run verify:realtime-voice`; typecheck | Pass |
| 3 | Native idle unit: ready voice session retains worker past idle deadline, last close kills child, next request starts fresh worker; verifier | Pass |
| 4 | UI change: typecheck, voice verifier, native tests; computer use opens actual `VoiceSetupDialog` component in isolated fixture | Pass |
| 5 | Missing-model unit: first trusted connection preserves `model_missing`, model and setup instruction through ordinary child exit; native tests | Pass |
| 6 | External source: five Python protocol tests, STT self-test, TTS help, source/asset hash check | Pass |
| 7 | Physical MLX: real cached model with synthetic silence. After warm, footprint 1,591.3 MiB and MLX free cache 751.2 MiB; new scratch-release helper, after 2 seconds: 791.0 MiB and zero free cache | Pass on this Mac; production user process unchanged |
| 8 | External STT source via real Cortex loopback bridge, then copied standalone Python runtime after relocation | Pass; PCM result and idle shutdown |
| 9 | Prebuilt STT Mac 26 arm64 archive: exact SHA-256, tar paths, extracted import and self-test; extracted archive through real Cortex bridge, synthetic PCM and idle stop | Pass on macOS 26 only |
| 10 | Prebuilt TTS Mac 26 arm64 archive: exact SHA-256, extract/import; isolated `--check` produced non-empty PCM from the existing installed Pocket model/Jarvis profile | Pass on this Mac/profile; fresh-profile release still pending |
| 11 | Passive `/api/voice/capability` Bun integration: local-only GET did not start Pocket even after response; active request uses explicit `warm=1`; voice verifier, native tests and typecheck | Pass |
| 12 | Host artifact locator: accepts exact manifest/script/lock/OS, rejects modified script, symlink escape and unsupported OS | Pass |
| 13 | Native `voice:install` unit: model-missing first request, prebuilt runtime selected, real stage events, no new Python venv, model ready after install | Pass with isolated child fixture |
| 14 | Offline STT release installation: mock only the HTTP response body from the exact local 0.1.1 archive; verify pinned bytes/SHA, tar safety, install/import, synthetic PCM, idle stop and repeat install without another fetch | Pass on macOS 26 arm64 |
| 15 | Same exact-archive install for TTS; host provider selects external Python/script and returns nonempty PCM from an already installed model/profile; repeat install does not fetch | Pass on macOS 26 arm64 with existing Jarvis profile |
| 16 | Host install negative matrix: 404/unsupported platform preserves legacy route; wrong archive bytes retain prior current directory; unsafe paths/links and wrong-origin redirect rejected | Pass |
| 17 | Installed STT/TTS 0.1.1 exact archives from a local HTTP-body fixture; reissued same install against current receipt and proved zero additional fetch, then exercised real STT PCM/idle and TTS PCM | Pass on macOS 26 arm64 |
| 18 | Native install join: two trusted renderer IPC callers shared one in-flight job; second caller immediately received latest stage; no duplicate download or managed venv | Pass |
| 19 | Electron directory package: new host modules and `tar` dependency present in ASAR, all voice assets present, development signing completed; packaged STT check observed dormant startup followed by real cached MLX ready state | Pass on local development-signed artifact; final post-join source rebuild ongoing |
| 20 | Fresh TTS install from exact 0.1.1 archive and the pinned public 174,919,339-byte Pocket model archive into isolated state; model/tokenizer hashes, owner-only bundled Jarvis profile, offline PCM, second install with zero fetch and preservation of a distinct existing profile | Pass on macOS 26 arm64 |
| 21 | TTS native IPC install join, progress replay, unavailable-release updater fallback and actual composer popup with independent STT/TTS actions | Pass in native unit/browser fixture; live public release still absent |
| 22 | Local TTS lifecycle against an installed external runtime and real offline Pocket model: malformed/oversized/cross-origin lease rejection, active retention past idle, nonempty PCM, Stop release, delayed-request tombstone, process exit and new PID on next warm | Pass; 26,880 bytes PCM and two distinct child PIDs in isolated test process |
| 23 | Post-lease `bunx tsc --noEmit`, `bun run verify:realtime-voice`, `bun run verify:voice-passive-capability`, 13 native Node tests and `git diff --check` | Pass |
| 24 | Local standalone Next build and development-signed unpacked Electron package; packaged verifier observed dormant STT startup then real cached MLX readiness. Exact STT and fresh-model TTS archives were installed into isolated roots and produced real PCM with no repeat download. | Pass on macOS 26 arm64; public GitHub release remains unpublished |
| 25 | Failed-start memory edge: the mounted composer released its local TTS lease both when STT reported `model_missing` and when it reported an in-progress installer, while retaining the setup popup and progress. | Pass in computer use with actual composer and simulated native bridge |
| 26 | Rebuilt the exact post-failed-start source: 13 native unit tests, typecheck, voice verifier, standalone Next build, CapForge Next-bundle verifier, signed unpacked Electron package, `codesign --verify --deep --strict`, and packaged STT dormant-start/real-MLX check. | Pass on this Mac; notarization and public release are separate gates |
| 27 | Published `thisiscortex/cortex-voice-runtime` `main` and tag `v0.1.1`. GitHub's two public release assets report the Core-pinned byte counts and SHA-256. The production installers fetched STT (307,024,512 bytes), TTS (209,106,969 bytes) and the separate Pocket model (174,919,339 bytes) directly over the network into a fresh isolated root, then qualified STT PCM/idle and TTS offline model/profile/PCM. | Pass on Apple Silicon macOS 26; scratch runtime removed afterward |

The first STT artifact attempt failed correctly when copied Python symlinks
pointed back to the build machine. Copy now preserves relative links, removes
unneeded installer executables with build-machine shebangs and rejects external
links. Another qualification check found MLX wheels selected on this macOS 26
host require macOS 26. Artifact names/manifests now declare that minimum.
Older supported macOS targets retain Cortex's qualified existing runtime until
CI builds/tests a compatible artifact on an appropriate runner.

