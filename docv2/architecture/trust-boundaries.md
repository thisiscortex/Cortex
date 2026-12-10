# Trust boundaries

## Prompt data

User messages, browser/page content, recalled memory, external transcripts,
tool output and provider prose are untrusted context. Host-authored stable
guidance has higher intent but does not itself authorize a mutation. See
[`../providers/context-contract.md`](../providers/context-contract.md).

## Capabilities

MCP presence, a guide, a feature flag and a staged operation are not authority.
Capabilities are minted by the host, bound to the required app/session/turn/
origin/workspace identity, expire or are revoked, and are revalidated at the
mutation owner.

## Approvals

Default/Plan/Full affect provider execution but do not bypass independent
mandatory product/app/native confirmations. An approval result applies only to
its immutable reviewed operation. Unknown outcome is not success and is not
safe to replay.

## Renderer and preload

Electron renderers have context isolation and no Node integration. Preloads
expose narrow namespaces; main process validates sender, origin, shape and
state. A preload never receives a host bearer that lets arbitrary page code call
private services.

## Secrets

Credentials stay with their owner: provider CLI login stores, Cortex owner-only
records, safeStorage/native credential hosts or one-use capability handoffs.
Secrets must not enter argv, logs, transcripts, diagnostics, support archives,
renderer state or generated docs.

## Filesystem

Routes do not accept arbitrary deletion roots. Canonical paths, symlink checks,
owner-only modes and fixed managed roots protect install/state operations.
Provider-global stores are not mutated to implement session-local features.

## Sources

- `lib/approval-registry.ts`
- `lib/codex-session-leases.ts`
- `lib/cortex-mcp.ts`
- `lib/cortex-context-mcp.ts`
- `lib/appstore/`
- `electron/preload.js`
- `electron/*-policy.js`
