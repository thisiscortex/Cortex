## Voice startup memory cache

`lib/voice/context/startup-memory.ts` stores derived summaries only in process
memory, keyed by product/provider/provider-home/session/cwd identity and a visible
completed-transcript SHA-256 revision. At most 32 entries hold a 4,000-string-unit
summary each; source inference is bounded to 32,000 text units. Evidence references
are checked against supplied source rows. Source omissions are explicit;
citations do not themselves prove a model summary correct. No source text or
summary is logged. Only size, duration, coverage and success/fallback metadata
reach the local voice log.

Encrypted chats are excluded even while unlocked. Publication rechecks source
access, identity and revision; a two-second sweep cancels/evicts entries on lock,
provider-home change or ten-minute expiry. Deletion makes publication fail and
prevents later reads; remaining process entries expire. Restart drops all summaries.
`CORTEX_VOICE_STARTUP_MEMORY=0` disables inclusion/new generation without touching
provider history. This cache stores no audio.

Full Codex compressed transcript reads use private `cortex-codex-read-*`
temporary directories and 0600 decoded JSONL files, removed in `finally` on
success, decoder failure or parser failure. The decoder writes to disk rather
than retaining its whole stdout, and has a 30-second kill deadline. Cache
publication rechecks the original compressed archive revision. Provider source
archives are never rewritten by this read path.

Legacy-client playback-ready nonces, health observations and recovery counters are ephemeral
per-call state. At most 32 pending nonces expire in five seconds; acknowledgements
require the exact live voice handle. Neither nonces nor microphone identity is
persisted or included in memory inference. Device/group IDs are compared locally
only. Diagnostic logs may contain bounded capture level/energy, RTP packet delta
and a live-track boolean; they never contain captured audio or device IDs.
Recovery rebuilds the speech transport, retains the durable provider transcript
and does not replay an incomplete instruction. Cold orientation/recall spend
remaining space on older visible evidence within their existing 8,000/10,000
string-unit budgets, including corrections with weak cross-language overlap.

Four-provider skill recipes install immutable source snapshots under
`<CORTEX_DATA_DIR>/skill-bundles/<name>/<source-sha256>/` and atomically write
`<name>.receipt.json` with dependency/provider outcomes. Native skill roots are
Claude `.claude/skills`, Codex `.agents/skills`, Antigravity
`.gemini/config/skills`, and Muse `<XDG_CONFIG_HOME or ~/.config>/muse/skills`.
Complete payload copies carry `.cortex-bundle.json` provenance; conflicting
existing contents are preserved. Provider-native CLIs own registration and
readback; secrets must not be placed in recipes. Install commands receive argv
without a shell. Dependencies are probed first, installed only when missing and
probed again. A failed provider leaves an explicit partial receipt for retry.

Receipt v2 distinguishes created/adopted skill and MCP state, stores exact argv
and skill payload hashes, and records dependency ownership/probe/uninstall steps.
Managed releases contain their own venv, node_modules, downloaded apps and libs;
removing the release reclaims these together. Pre-existing resources are retained.
For shared external resources, cleanup authority transfers to remaining bundles;
the final owner executes recorded uninstall steps and reprobes. Changed skills
or MCP entries are preserved with a partial removal receipt. Legacy receipts
without ownership are not sufficient proof for deleting global dependencies.
PID-bearing per-bundle locks recover only after their owning process is gone.

YouTube Brain build progress adds only process-memory snapshot metadata: bounded
display name/input kind and selected-transcript total/processed/succeeded/failed
counters. Manager and its background popup read the same owned jobs. Popup
acknowledgement and transient stale-read state remain renderer memory. A bounded
window-global registry keeps at most 100 observed owner routes, only YouTube
build receipts, and a pending request to reopen the owning Manager. The workspace
observer polls each original scoped route only while that session hook is absent;
it does not collect media transcript text or auto-select background results.
No storage schema or migration is added. Existing session scoping, job retention and loss on
server restart remain unchanged; closing Manager never cancels accepted work.

