### OpenBot AG-UI bridge state

The OpenBot coworker route uses `OPENBOT_DIR/agui/` only as the ephemeral
provider working directory. OpenBot owns and resends its external thread;
Cortex does not copy that thread into a second conversation store. Any provider
rollout/transcript created by the invocation stays in the selected provider's
normal provider-owned root.

`OPENBOT_DATA_DIR/agui-runs.jsonl` is an owner-only, best-effort diagnostic with
at most 200 recent lines and a 512 KiB rewrite ceiling. Each line contains only
timestamp, lifecycle kind, bounded run id, request byte/message/tool counts,
message roles, outcome/tool name, or stable public error code. It never stores
message/system text, tool arguments/results, provider reply/error text, local
paths, or the managed agent token. The file is mode `0600` on POSIX; diagnostic
failure never fails the run.

