## Antigravity provider

`lib/antigravity-store.ts` merges three kinds of history:

- `agy` CLI conversations used for writable turns;
- Antigravity agent conversation stores; and
- Antigravity IDE stores/brain logs imported as read-only history.

Imported session IDs are marked (for example, `import:`) and must not be sent as
resumable writable sessions. The provider runner enforces this boundary before
auth discovery or process launch and returns `409` with
`code: "antigravity_session_read_only"`; the renderer's read-only state is not
the security boundary.

The session catalog independently scans all three roots without parsing full
imported DB/PB conversations. Writable `agy` rows use its cwd cache; agent and
IDE rows use at most 512 KiB of their brain JSONL metadata and retain the
`import:` prefix. Missing bounded cwd metadata keeps coverage partial and places
the row in an explicit source fallback project rather than silently dropping it.

`lib/usage/antigravity-quota.ts` reads the CLI's built-in `/usage` command in
JSON print mode, accepting only a successful zero-turn result. Subscription
remaining and reset times come from its named model groups; transcript token
estimates do not define account quota. Unsupported/older CLIs and failed reads
show unavailable or retained stale limits without changing sign-in state. Burn
omits Live/Outdated badges; hover details retain the reading's source/time.

`lib/antigravity-cli-runner.ts` invokes `agy`, discovers/persists the durable
conversation ID from logs/cache, and temporarily patches the Antigravity MCP
config for enabled Cortex servers (computer control, native scheduling, and the
installed AI Trader app). It restores the previous config after the turn.
Because `agy -p` has no separate hidden-context input, Cortex still sends fork
bootstrap and other untrusted per-turn memory inline for model continuity;
`lib/antigravity-store.ts` removes those host-owned wrappers only at normalized
readback and never rewrites the provider transcript or excludes its input-token
cost.
`agy models` remains a cached setup/catalog probe and runs in the background on
a first turn: a timeout or transient catalog failure cannot delay or block a
real `agy -p` turn. Once a completed probe explicitly shows that the CLI is
missing or signed out, later turns fail fast with that concrete reason.
Current Agy builds emit `<stable id><TAB><display name>` rows; Cortex passes the
display-name column accepted by `agy --model`, while retaining compatibility
with older one-column output. Turn completion invalidates provider inventory
caches, and exact session cwd resolution reads the provider's session→cwd cache
directly rather than relying on a possibly stale project grouping.

Cortex now resolves CLI history through its own session metadata first, then
the latest-conversation cache and durable `trajectory_metadata_blob.data`
workspace URIs in each conversation DB. Imported DB history also reads that
workspace metadata before the legacy step parser. This prevents absent cache
entries or tool-path heuristics from grouping known sessions into home or
unrelated tool directories. The session catalog uses the same app/DB evidence;
genuinely missing workspace metadata keeps coverage partial.

Steering uses interrupt-and-resume only after Cortex can prove the conversation
ID is resumable. Model reasoning tiers are encoded in the model display names
rather than a separate reasoning picker.

