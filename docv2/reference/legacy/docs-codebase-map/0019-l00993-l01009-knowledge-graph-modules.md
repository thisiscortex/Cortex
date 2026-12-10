### Knowledge Graph modules

| File | Role |
|---|---|
| `lib/knowledge-graph/index.ts` | Public subsystem exports and high-level entry points. |
| `lib/knowledge-graph/types.ts` | Source document, entity, node, edge, graph, and search shapes. |
| `lib/knowledge-graph/indexer.ts` | Collects bounded conversations, code, docs, commits, and pull-request source documents. |
| `lib/knowledge-graph/extractor.ts` | Heuristic and optional provider-assisted entity extraction. |
| `lib/knowledge-graph/builder.ts` | Orchestrates full builds, limits, deduplication, and graph relationships. |
| `lib/knowledge-graph/vault.ts` | Writes and reparses the Obsidian Markdown source of truth, including incremental contributions. |
| `lib/knowledge-graph/search.ts` | Vault/entity/conversation search and result ranking. |
| `lib/knowledge-graph/lock.ts` | Serializes graph writers and prevents overlapping mutation. |
| `lib/knowledge-graph/colors.ts` | Entity colors for CSS and the canvas graph renderer. |

`lib/obsidian-skills.ts` and `scripts/obsidian-skills/` are the separate live-vault
agent skill integration; they are not the graph builder itself.

