## Session directory metadata

All seven local engines capture app-owned, write-once metadata for new and
resumed sessions; continuations and portable forks capture the child identity
when it becomes resumable. Native Codex Realtime also captures its durable
adoption/resume path. Directory resolution prefers that metadata and existing
fork target receipts, then provider-native metadata, then explicit cwd fields
in complete transcript records without a first-64-KiB cutoff. See
[Session metadata](SESSION_METADATA.md) for the engine-by-engine storage audit,
Windows drive/UNC handling and the distinction between a metadata capture time
and an external session's original creation date.

