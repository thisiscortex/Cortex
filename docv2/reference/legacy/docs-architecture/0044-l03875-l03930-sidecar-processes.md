## Sidecar processes

The desktop Google Account wizard prepares the user's project in an isolated
Electron console window. Google consent opens in the visible Cortex Internal
Browser and completes through PKCE plus a local callback. Settings closes when
the consent page opens so the embedded browser remains usable. Electron protects a local device key with
`safeStorage` and hands it to its Next utility process on the private parent
channel. The provider MCP is a loopback proxy that receives a host capability,
never the device key or a Google credential. Chat sends require a turn-bound
Cortex permission card showing the full reply and resolved recipient.
The MCP sends its host-owned workspace root beside that capability. Service
modules under `scripts/google-cloud-mcp/` enforce path containment, bounded
Google responses and no-overwrite writes beneath `google-downloads/`. The host
uses a declared per-tool read/write/always-approve policy; send, share and
trash actions always render the resolved operation card.

Gmail Auto-Reply uses Gmail History and sends matched replies via the local
Google grant, or, when the user picks the connector source, reads and replies
through the Gmail connector of their Claude or Codex account (one restricted
provider turn per call, checked afterwards). It keeps a durable processing ledger and addresses replies to
the original sender. The worker stays host-owned because the Google token never
leaves Cortex; the `gmail-auto-reply` App Store add-on (package-only, App API
1.23) gates it and contributes an MCP that calls `gmailAutoReply.status` /
`gmailAutoReply.control` on its host bridge, a first-party compatibility
contract like the messenger session map rather than a general mail permission. Accountant uses the same local grant for Drive, Sheets,
and Docs operations. Model inference receives bounded application data.

Release workflows build the same cross-platform `support.tar.gz` through
`scripts/build-support-bundle.mjs`. It stages tracked `bot/`, `subscriber/`,
launcher and script inputs plus the four required transcript build artifacts;
`scripts/` uses the standalone `shouldCopyScriptAsset` exclusion policy.
Pocket release weights remain separate; the bundled Jarvis clone and Pocket
configuration remain runtime inputs. The generated root `package.json` declares
four Core runtime packages at exact root-lock versions, retains dependency
overrides, and has no dev dependencies
or root postinstall hook. Bun normalizes the reduced lock at build time without
installing modules or running lifecycle scripts; the builder rejects any
changed transitive resolution. `support-runtime.json` inventories entrypoints
and imports and marks installed support directories. A source checkout's
`app/` plus `next.config.mjs` takes precedence over this marker in
`setup.command`; installed support uses `bun install --production
--frozen-lockfile` (npm fallback: `--omit=dev`), while source/postinstall and
unmarked legacy setup retain their previous install/skip behavior. Windows
setup uses the same `scripts/install-support-runtime.mjs` migration. It installs
into a marked sibling stage, checks inventory import resolution stays inside
the staged modules, and only then replaces the generated root `node_modules`.
The stage drops declaration files, standard JS/CSS source maps and the known
fluent-ffmpeg coverage report; runtime code/data/native binaries/licenses remain.
The previous tree is restored on activation failure and reclaimed on success;
stale marked stages and an interrupted rename recover on the next run. Source
checkouts and unmarked legacy directories retain their previous behavior.
Settings, credentials and messenger profiles are outside this migration.
Support setup failure is terminal for the macOS installer. Messenger worker
source, dependencies and browser provisioning remain in their App Store packages
and are not reintroduced into Core's support archive.

