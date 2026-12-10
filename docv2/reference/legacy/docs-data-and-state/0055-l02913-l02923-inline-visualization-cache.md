## Inline visualization cache

`VISUALIZE_CACHE_DIR` under the Cortex state root stores SHA-256-addressed HTML
fragments, stable reference pointers and bounded widget-state JSON. Provider
transcripts and source HTML are never rewritten. First registration freezes a
reference; a source rewrite in a later message creates a new snapshot. Missing
cache entries can only be reconstructed while the source still exists. Cache
cleanup bounds snapshot storage to 128 MiB and removes orphan reference/state
files. Widget state accepts JSON objects up to 16 KiB, without image attachments;
`modelContent` is stored but not appended to provider prompts.

