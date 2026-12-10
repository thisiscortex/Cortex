## Skill bundle installation

`POST /api/skill-bundles` accepts an agent-reviewed version-1 recipe with
absolute staged `source`, complete relative `skillPath`, dependency probe and
per-platform install argv arrays, setup/verify argv arrays, and optional stdio
MCP argv/read-only smoke tool. `${ROOT}` expands to the managed release. The
request requires a loopback same Origin plus `x-cortex-skill-install: 1`; body
limit is 128 KiB. A recipe is an execution plan, never a trusted upstream file.
It returns 202 `{id,status:queued}` before acquiring the Antigravity config
lease. `GET /api/skill-bundles?id=…` returns queued/running/complete/partial/failed
with per-provider results. The initiating Antigravity turn must end before
installation can acquire the lease. Job status is process memory; receipts are
durable, and absent jobs after restart return 404 rather than invented success.

POST `{action:"remove",name}` queues ownership-checked bundle removal under the
same config lease; terminal result is removed or partial. GET `?name=<name>`
reads a durable receipt after restart. Receipt v2 records per-provider ownership,
exact MCP argv, payload hashes and dependency cleanup metadata. External missing
dependencies require per-platform uninstall argv and a stable resourceId is
recommended for sharing. Managed runtime dependencies are removed with release.
New sessions receive fresh skill/MCP discovery after either operation.

