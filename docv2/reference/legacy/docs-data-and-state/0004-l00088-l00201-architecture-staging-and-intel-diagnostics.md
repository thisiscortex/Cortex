## Architecture staging and Intel diagnostics

`.next/target-modules/arm64|x64` contains disposable, locked target dependency
installations. `.next/electron-app/node_modules` points at the selected staging
tree only while packaging; checkout `node_modules` and provider state remain
host-owned. Packaged smoke uses a marked/live-owner OS temporary appData root
via `CORTEX_MACOS_RELEASE_SMOKE_DIR` or the Windows verifier's
`CORTEX_WINDOWS_RELEASE_SMOKE_DIR`; ordinary launches keep their product
userData/singleton. These paths are ignored build output, not persistent product state.

`<data>/runtimes/uv/<version>-<target>/` holds the managed uv (marker `.cortex-uv.json`); safe to delete. `<data>/runtimes/ffmpeg/<build>-<target>/` holds the managed FFmpeg/ffprobe downloaded on demand (marker `.cortex-ffmpeg.json`, GPL `NOTICE.txt`); safe to delete. `<data>/runtimes/python/<version>-<target>/` holds the managed CPython downloaded on demand (marker `.cortex-python.json`; `<data>/runtimes/.locks/` holds single-flight locks); safe to delete, it is re-downloaded. `.cortex-run/appstore-bun-runtime/1.3.12/` is the matching cache for the pinned bun archive. `.cortex-run/appstore-node-runtime/24.22.2/` is a rebuildable build cache for
the exact official Node archive used by App Store products. It contains no user
or provider data and never enters support archives. Packaging verifies the
source-pinned SHA-256, then writes the selected architecture under the signed
application resource `Resources/appstore-node/`; that resource is immutable
application code, not Electron `userData` or an app-owned runtime directory.
`CORTEX_APPSTORE_NODE_ARCHIVE` may name an offline build input only when it is
a regular file with the same pinned digest.

Windows local releases hold an exclusive handle on the ignored
`.cortex-run/windows-release.lock`; the inert file remains after the handle closes.
They temporarily stamp `version.json`, preserving and restoring its exact original
bytes, including a valid unstaged stamp left by an interrupted older release.
An owned OS temporary `cortex-windows-release-*` home isolates build-time tracing;
Self-debug request/stage records are ephemeral memory under
`lib/self-debug/`: each renderer retains its same-origin session/catalog GET
ring, and Next uses process-global AsyncLocalStorage plus a separate server
ring so route bundles correlate the same request ID. Each ring is capped at
200 records/256 KiB, with ten-minute retention. An error surface freezes up to
20 same-provider catalog/exact-session records. The server revalidates the
incident's fields and attaches only matching, unexpired host records.
No request headers/bodies, arbitrary query strings, successful transcript
responses, raw provider payloads or credentials are retained. Scoped session
identity and allowlisted resolver decisions remain local until the user clicks
diagnosis; that action sends the sanitized packet and application/state roots
to the selected diagnostic provider. The provider may persist its independent
diagnostic conversation through its ordinary transcript policy. Cortex adds no
diagnostic file, automatic upload or disk log.

Feature records use a separate process-global, ten-minute, 200-record/256-KiB
store with at most 32 stages per record. Live retention is refreshed by
observation; repeated poll responses are coalesced and later phases/result
replace older intermediate stages, preserving the start. A completed/frozen
record expires ten minutes after its last capture. A live App Store operation retains its
own ID; freezing creates a new immutable record, so polling/retry cannot alter
an error's evidence. Version-2 inputs contain only a host ID and exact app ID,
page ID/ref epoch, or local provider/slug/session operation identity.
Session-operation records add only allowlisted stage metadata such as provider,
target provider, mode and surface; no prompt, transcript, cwd, URL or tool
arguments are retained. The server rejects expired/mismatched records. On capture
expiry/restart the UI requests an explicitly unknown snapshot, with any current
manifest receipt identified as current readback rather than original evidence.
A missing manifest receipt does not imply a native app is uninstalled.

API 1.19 app-MCP fatal reports retain only app identity, canonical provider and
one of two fixed codes; stderr, stack, tool arguments/results and conversation
content are never stored. They reuse the app-bound target so existing diagnosis
and expiry rules apply without a new file.

Install log lines, page text/title/path/query, selectors, headers, cookies,
request/response bodies and console text/stacks never enter feature evidence.
Browser logs are projected to request ID, method, status, resource type and
HTTP(S) origin (without path/query), plus console level; only the same page in
the action interval with an unchanged known epoch qualifies. The same bounded
projection is returned to a browser/MCP caller on action failure or in App Store
MCP job status. The diagnostic provider receives the host projection only after
the user clicks diagnosis. Existing browser logs retain their original owner
and retention rules; the feature observer adds no persisted diagnostic store.

Mounted verifier screenshots
live only under ignored `.cortex-run/self-debug/`.

it is removed in cleanup. HOME/USERPROFILE, heap/runtime paths, product overrides,
publication credentials and other changed environment values are process-local
and restored to the caller. GitHub tokens remain in the release process and are
removed from the build subprocess environment; no credential is written to the
release artifacts or temporary build home.

`scripts/collect-intel-diagnostics.sh` writes a private archive in Downloads (or
an explicit output path). Its Node companion uses a fixed allowlist: OS/CPU/RAM,
main executable architecture, public About metadata, bounded install/update logs,
one fixed app-log path if present, and an explicitly supplied checklist. It
never reads config, provider transcripts, cookie stores or credential files;
log sanitization retains Builder's GitHub credential filters and also removes
credential-bearing lines, common API/JWT secrets and URL credentials. Symlinked
logs are rejected. Missing log/endpoint evidence is recorded as unavailable.
The tester reviews the archive before sharing; screenshots are provided
separately. Generated archives never belong in Git.

Codex and Claude sub-agent transcripts remain provider-owned files. Codex
children are separate rollouts under `~/.codex/sessions/`; Claude children are
`~/.claude/projects/<slug>/<sessionId>/subagents/agent-<id>.jsonl` with optional
`.meta.json`. Cortex only reads them and keeps the UI registry in memory; it
does not create a second persisted transcript or decrypt Codex messages.

Sub-agent acceleration remains process-local. Server memory retains at most 512
small Codex header facts and 64 derived registries, keyed by exact file revision;
neither contains raw rollout text. Renderer memory retains at most 12 child
pages (2 Mi characters each, 8 Mi characters total) and 32 registries (512 Ki
characters each, 2 Mi characters total), plus ref-counted in-flight requests.
Chat Lock seal/reseal, session/project deletion, renderer revocation,
reload/process exit clear them and abort client reads; an in-flight Muse read is
epoch-fenced from repopulating a purged cache. Cortex writes no decoded child
projection or second transcript file.

Codex's provider-owned rollout history can include native developer-role items
that Cortex appends through app-server `thread/inject_items` to refresh resumed
host guidance. They are not `session-settings.json` data or user-authored
transcript rows; they remain provider history and consume provider context.
The same rollout can also hold user-role items that carry a turn's hidden
runtime-memory/surface-context block, written just before that turn starts.
They contain the exact marker text, so the Cortex reader strips them to empty
and skips them; they likewise remain provider history.

