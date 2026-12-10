# Voice extraction verification log — 2026-09-28

Status: **v0.1.1 public voice source and macOS 26 arm64 release qualified on this
Mac**. This is measured evidence, not a claim that all platform releases or
the separate CapForge migration have shipped. Cortex work stayed on `main`.

## Runtime and privacy boundary

The existing Cortex desktop process and its voice children were not stopped or
restarted. Backend probes used short-lived separate Python processes, a 250 ms
buffer of synthetic silence, cached models only and disabled model networking.
The UI fixture runs in a local Chrome tab with simulated native responses; it
does not open a microphone or call a provider. The real app was inspected by
computer use to confirm the composer still rendered after hot reload.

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

## Computer use scenarios

The first five cases used the production setup component mounted in a local
browser fixture, followed by two actual composer integration cases. AX state and
screenshots were inspected; the fixture contains no account or microphone data.

1. Missing both STT/TTS shows one accessible dialog, two independent actions,
   close control and text-chat continuation copy — pass.
2. Clicking STT setup shows its current step and accessible progress — pass.
3. TTS setup shows the updater-supplied estimated percentage and phase — pass.
4. Closing the dialog during STT work does not cancel it; the fixture reports
   STT ready afterward — pass.
5. Simulated TTS failure presents an alert and retry; retry resumes progress —
   pass.
6. In a mounted `ChatInput` fixture, clicking the actual continuous-voice button
   against a `model_missing` native response automatically opens the dialog with
   STT/TTS recovery actions — pass.
7. STT progress events from the existing preload contract update the composer
   popup; after STT completes, TTS installation remains available — pass.
8. The mounted composer also shows TTS updater phase and estimated percent — pass.
9. An explicit `runtime_download` event shows **75 of 300 MiB downloaded** and
   a 25% accessible progress value; model setup returns to stage labels — pass.
10. Dark/light contrast and Vietnamese labels were inspected. Missing-model
    recovery displays a Vietnamese explanation; buttons and progress remain
    visible without horizontal overflow at the tested desktop size — pass.
11. With an `installing` bridge status, the actual composer reopened the setup
    dialog and restored the current **210/300 MiB** stage instead of starting a
    second UI install — pass against isolated native-response fixtures.
12. After the TTS lease and progress-order change, the mounted Vietnamese
    composer was reloaded. Missing STT/TTS actions appeared together, native
    TTS setup showed **50/200 MiB**, then **70/175 MiB** with the correct
    accessible percentages; after success only the unfinished STT card remained
    — pass.
13. With STT unavailable, computer use observed the missing-model popup and
    one local-TTS lease release. With an in-progress STT install, it observed
    the progress popup, closed it, saw inline progress continue, and observed
    the same lease release — pass. This prevents a setup-only screen from
    keeping Pocket in RAM indefinitely.

The mounted UI uses deterministic simulated installer responses. A direct
public-release download into fresh isolated state now passes separately; a
physical microphone turn in packaged Electron remains a separate gate. The live
Cortex dev app still renders its provider/session/composer controls after hot
reload; it was not forced into a missing-model state by deleting user data.

## Release gates still open

- The final local build/package gate and direct public-release install passed
  on macOS 26 arm64. A packaged physical-microphone turn remains untested.
- Public Jarvis clone redistribution provenance is not established in current
  checked-in docs, so public voice source/artifacts omit it. The exact fresh
  install path qualifies the profile already bundled by Cortex into private
  local state and passes offline PCM; publishing the clone itself remains out
  of scope until its redistribution rights are reviewed.
- Missing/unsupported release continues through the legacy installer.
  macOS 14/15, Intel macOS, Windows, production signing/notarization and
  CapForge migration remain unverified. No aggregate memory or install-speed
  claim is made for platforms without the same measured path.
