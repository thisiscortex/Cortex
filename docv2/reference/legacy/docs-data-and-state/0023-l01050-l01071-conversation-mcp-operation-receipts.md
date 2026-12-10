### Conversation MCP operation receipts

Conversation MCP reads the existing provider transcripts, Knowledge Graph vault,
session catalog and web/Cowork source routes. It creates no second persisted
transcript/index/cache and writes no transcript export file. Normalized JSON or
Markdown content is returned in bounded fragments with source/content-hash
cursors; recognized credentials, reasoning, hidden wrappers and embedded media
are excluded using the existing export policy. Provider error text is not echoed.
Source content remains untrusted quoted data. A provider may retain its ordinary
MCP tool-result transcript according to its own history policy.

Fork/import/merge mutations continue to write only their existing owner stores
(session-forks/session-merges and the explicitly selected imported project).
`lib/conversation-mcp/operations.ts` keeps at most 128 host-memory receipts,
scoped to the authorizing session with request-id deduplication and pending-target
locks. No raw approval/capability token is in a public receipt. Completed receipts
expire after one hour when new operations are admitted; pending/unknown receipts
are retained. Host restart loses all receipts and locks: unavailability must
never be treated as success or permission to retry. Stop before dispatch prevents
a write; a started import/merge can finish after caller disconnection/Stop and
the same session's next authorized turn can inspect its receipt.

