### Windows managed Rust setup verification (2026-12-07)

At main `c80c72fb`, Rust/Cargo were absent while the Visual Studio 2022 x64 C++
tools and Windows SDK were present. Windows Rust provisioning is implemented
in the shared production host path, rather than a QA-only installer override.
Using the normal Electron development entry and an isolated profile, Computer
Use reached Builder with the owner's authorized existing credentials. The
confirmed Rust setup downloaded and installed the real pinned compiler; cargo
and rustc both reported 1.92.0. The bootstrap installer was removed, system/user
PATH stayed unchanged, and the private compiler was recognized after relaunch.
A real Codex-authored Rust QA Counter passed all 19 source checks and installed
as a hosted app. Its frozen dependency step first reproduced Bun's Windows
`ENAMETOOLONG` on the long managed source path. Sharing Electron's verified
temporary execution-junction helper fixed that production path; the UI retry
completed Bun 1.3.14 plus locked Cargo fetch successfully. Receipts remain in
the original trusted revision and the temporary junction is removed. macOS
retains its original dependency execution path.

Only after live acceptance were Windows authoring/exact-pin and execution-path
regressions encoded. Evidence and individual verifier logs are under
`C:/Users/example/AppData/Local/CortexQA/Tauri-20261207/`, including
`rust-ready.png`, `rust-install-verification.json`,
`tauri-dependency-enametoolong.png` and `tauri-dependency-short-path-result.png`.
The first Cancel click raced completion, so installer cancellation is unproven.
Local Tauri artifact compilation still has its existing macOS-only gate;
Windows native EXE build/lifecycle and production packaged acceptance are not
established by this dependency-install proof. This is not a full-flow PASS.

