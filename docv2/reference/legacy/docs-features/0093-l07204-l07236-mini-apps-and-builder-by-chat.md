### Mini apps and Builder by chat

On Windows x64, Builder's new-app and selected-Tauri views offer **Install Rust
toolchain**. Cortex downloads a checksum-pinned official installer and manages
minimal Rust/Cargo 1.92.0 in its own data directory. The user can see download
and install progress, expand logs, cancel and retry; no manual Rust setup or
system PATH edit is required. The confirmed native Tauri dependency step uses
the same provisioner. Existing C++/SDK prerequisites and local Tauri artifact
platform restrictions remain separate gates. macOS keeps its existing resolver
and UI.

Windows Codex source attribution recognizes the observed literal file-map
writer that creates parents and uses `Set-Content` with `body.trimEnd()`.
Only that complete static mapper/call shape is accepted. Dynamic values,
escaping keys, changed working directories and appended code remain unproven;
the renderer cannot assign authored provenance.

In any ordinary chat the user can ask the agent to do what the Mini app studio
and the mini app toolbar do: list apps, create one or add a folder, choose its
repository, sync to GitHub, run the release checks, publish, follow or stop a
release, retry the Windows build, install an app from the chat, open, update,
run, build, change permissions, uninstall or delete it, and open Builder on it.
Pushing, publishing, installing, updating and deleting wait for an approval card
in that chat even in Full mode; native build steps, permission changes and
uninstall show the usual desktop dialog. Open windows follow along: the studio,
release lanes, toolbar list, project bar and sidebar badges reread after each
agent action, Builder steps aside while the chat on screen waits for an
approval and returns afterwards, and a deleted app leaves them as after a click. Native actions need
the desktop app. Entering a Builder Pass or GitHub token and submitting an app
for review stay with the user. In a Builder target workspace the
`cortex_builder` tools also retry or cancel a cloud build and read Actions
minutes, publish channel, submission status and Builder Pass.

