### ChatGPT inline HTML widget projection

ChatGPT's remote conversation remains authoritative. Supported assistant widget
metadata is projected into response-local display markers plus bounded HTML
snapshots; neither provider transcripts nor local CLI state are rewritten.
Remote `/workspace` widget paths are identifiers only, never local file access.
Snapshots use the existing process-memory web-artifact LRU (64 entries, 16 MiB,
two-hour expiry), not persisted files. Each document is capped at 512 KiB and
each projected message at 16 widgets/2 MiB. The iframe receives no host bearer,
native bridge or access to host cookies or network requests. Inline size/navigation messages carry only snapshot identity and dimensions or
a slide-change notification and must match the exact opaque child window. A
navigation notification can reveal only its own focused frame. Clipboard copy
in ChatGPT removes its bound display markers; raw provider history and CLI copy
remain unchanged.

