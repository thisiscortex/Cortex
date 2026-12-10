### Storage (Settings › Storage)

Laid out like Claude Desktop's Storage panel: total, stacked bar and legend, then
Claude sessions, Codex sessions (when Codex has history), one "<provider> sessions" row for each of Meta, Local, Grok, Kimi and Antigravity that has data on this computer (`lib/storage/provider-homes.ts`; Meta and Local live in Cortex's state folder and are counted there, not again under Runtime), Local models (the shared Hugging Face, Ollama, Whisper and GGUF stores, with the Models panel's per-model delete inside Details), Runtime (App Store apps,
voice models, Claude Code versions, every other folder in the state folder) and
App caches and logs (including Electron's databases and browser profile) and Other
(what Cortex and the agents it runs leave in the system temp folder; measured and
cleanable, but outside the total and the stacked bar, and labelled as such — it is
the system's scratch space, not Cortex's own footprint), each with
Details; Open folder (Cortex, state, Claude, Claude Desktop, Codex, Codex Desktop, temporary files), Refresh and Clear cache and restart. Folders are measured by a
bounded async walker (symlinks not followed, hard links counted once). While a scan runs the header shows a spinner and a sweeping bar. The only
deletion of conversations is cleaning up sessions with no activity for 30/60/90 days (Claude, Codex, Meta, Local, Grok, Kimi; the last four go through their engine's own list, artifact paths and `deleteSession` in `lib/storage/engine-cleanup.ts`; Muse Code logs and Antigravity are display-only because Cortex cannot delete them),
after a preview and confirmation, each provider on its own; Codex's databases,
plugins and packages are display-only; Runtime lists each installed (or half-installed) App Store app with its size and an Uninstall that first states what is lost (the app and everything it saved, irreversibly; downloaded local models stay) and then runs the Store's own uninstall lifecycle (`components/settings/storage/RuntimeAppsPanel.tsx` over `components/app-uninstall/storeAppUninstall.ts`), while other Runtime folders stay display-only; models are deleted only through the Models panel (a model an app still uses asks for a second confirmation).
Other is the one group outside Cortex's own folders, and the only one that does not
count towards "Space you can free": the scratch folders Cortex, the
agent CLIs it runs and their uploads/transcodes leave in `/tmp` (and `os.tmpdir()`, a
different folder on macOS), which nothing else removes. Only a top-level entry whose
name starts with one of `TEMP_NAME_PREFIXES` (`cortex-`, `claude-`, `codex-`, `cc-socks`,
`local-whisper-`, `cua-`, …) and that the current user owns is ever counted, so another
program's temp files are neither listed nor deleted. Its cleanup takes a shorter window
than sessions — untouched for at least 1, 7 or 30 days — and after the preview each entry
is re-checked, so a folder a running task has written to since is skipped (that is also
why the live `claude-<uid>` scratch root is never taken while sessions are running).
See `plans/storage-management/`.

