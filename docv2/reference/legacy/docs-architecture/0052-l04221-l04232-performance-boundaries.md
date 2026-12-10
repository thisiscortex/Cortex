## Performance boundaries

- Project/session discovery, model catalogs, usage scans, and parsed graph data
  use bounded caches. Invalidate them after writes rather than removing bounds.
- Codex conversation reads support message pagination; the renderer should not
  eagerly render every message in very large rollouts.
- Internal browser diagnostic, history, context, action, extension-log, and
  recording collections are bounded.
- Knowledge Graph full builds bound documents, LLM concurrency, nodes, edges,
  and rendered graph nodes. Incremental turn sync avoids rebuilding the vault.
- Tool payloads and generated diffs are truncated/bounded before UI display.

