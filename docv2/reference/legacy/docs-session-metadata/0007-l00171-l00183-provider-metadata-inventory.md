## Provider metadata inventory

| Engine | Provider metadata | Transcript fallback / limitation |
| --- | --- | --- |
| Claude | Optional `~/.claude/projects/<slug>/sessions-index.json`, matching `entries[].sessionId` and `projectPath`/`cwd` | Project JSONL records carry `cwd`. The index is absent in some current installations; complete-line scanning handles those sessions. |
| Codex | Read-only newest `~/.codex/state_<n>.sqlite`, `threads.id` / `cwd` | `session_meta.payload.cwd` and subsequent explicit cwd fields in rollout JSONL or JSONL.zst. |
| Meta | Its isolated `STATE_DIR/.meta-model-api/codex-home/state_<n>.sqlite` | Codex-format rollouts under the same isolated home. |
| Local | Its isolated `STATE_DIR/.local-llm/codex-home/state_<n>.sqlite` | Codex-format rollouts under the same isolated home. |
| Antigravity CLI | `~/.gemini/antigravity-cli/cache/last_conversations.json` maps cwd to the latest ID; durable `<id>.db` also contains `trajectory_metadata_blob.data` with protobuf workspace URIs | Older IDs absent from the latest cache can recover from the DB. Current layout uses field 7 for the current workspace URI and 1.1 for workspace roots; length-delimited decoding avoids consuming adjacent tags as path text. Complete brain JSONL records are the final fallback. |
| Antigravity imported agent/IDE | DB trajectory workspace metadata first, then the existing imported DB/PB parser | Import IDs remain read-only; no resumable session or directory is invented if metadata cannot establish one. |
| Grok | `summary.json`, `info.cwd`, beside the session's `chat_history.jsonl` | Explicit cwd fields in transcript JSONL; encoded workspace names are not used as authoritative paths. |
| Kimi | `kimi.json`, `work_dirs[].path` plus optional `kaos`, matched to the workspace's MD5 identifier | `wire.jsonl`/`context.jsonl` explicit cwd fields, when present. The hash uses the provider's original path string before separator normalization. |

