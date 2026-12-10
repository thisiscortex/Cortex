# Obsidian-Backed Knowledge Graph & Global Search Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[git_version_control]] | [[mcp_and_skills_system]]  
> **Tags**: `#knowledge/graph` `#knowledge/obsidian` `#search` `#graph2d`

## 1. Overview & Purpose
Cortex includes an **Obsidian-backed Knowledge Graph** system that automatically extracts Entities, Relations, code snippets, documentation, and chat conversation histories from Agent turns to construct an interactive 2D Canvas knowledge graph.

Users can perform Global Search across all knowledge nodes, explore inter-concept relationships across the codebase, or let Agents work in the Obsidian Vault through the per-session **Obsidian skills** ([`scripts/obsidian-skills/`](../../scripts/obsidian-skills/README.md), vendored from kepano/obsidian-skills and driving the official `obsidian` CLI).

---

## 2. Knowledge Graph Extraction & Vault Persistence Architecture

```mermaid
flowchart TD
    subgraph DataSources["Knowledge Data Sources"]
        Transcripts["Conversation Transcripts"]
        SourceCode["Codebase Files & Functions"]
        GitCommits["Git Commits & Pull Requests"]
    end

    subgraph Subsystem["Indexer & Extractor Layer (lib/knowledge-graph/)"]
        Indexer["indexer.ts (Collect Source Documents)"]
        Extractor["extractor.ts (Heuristic & LLM Entity Extraction)"]
        Builder["builder.ts (Orchestrate Graph & Edges)"]
        Lock["lock.ts (Mutex Lock for Mutating Graph)"]
    end

    subgraph VaultPersistence["Obsidian Vault Persistence"]
        VaultWriter["vault.ts (Write & Parse Obsidian Markdown Files)"]
        ObsidianVault["Obsidian Vault Directory (~/.cortex-ai-sessions/knowledge/)"]
    end

    subgraph UIandMCP["UI & MCP Layer"]
        Graph2D["KnowledgeGraphView2D.tsx (HTML5 2D Canvas)"]
        ObsidianSkills["scripts/obsidian-skills (kepano/obsidian-skills via obsidian CLI)"]
    end

    Transcripts --> Indexer
    SourceCode --> Indexer
    GitCommits --> Indexer
    Indexer --> Extractor
    Extractor --> Builder
    Builder --> Lock
    Lock --> VaultWriter
    VaultWriter <--> ObsidianVault
    ObsidianVault --> Graph2D
    ObsidianVault <--> ObsidianSkills
```

---

## 3. Key Technical Details

1. **Obsidian Vault as Source of Truth**:
   - The Obsidian Vault Markdown files (`.md`) act as the persistent source of truth. Upon application restart, `vault.ts` parses these files to reconstruct the graph without data loss.

2. **2D Canvas Renderer (`KnowledgeGraphView2D.tsx`)**:
   - Renders node entities and edges on an HTML5 2D Canvas at 60 FPS.
   - Supports Drag, Zoom, Node Highlighting, and Entity Inspection on click.
   - Entity colors are mapped in [`lib/knowledge-graph/colors.ts`](file://<repo-root>/lib/knowledge-graph/colors.ts).

3. **Global Search Integration**:
   - Global Search (`components/GlobalSearch.tsx`) provides instant search across conversation histories, Knowledge Graph entity nodes, and web side-chat sources.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| KG Subsystem Index | [`lib/knowledge-graph/index.ts`](file://<repo-root>/lib/knowledge-graph/index.ts) | Public API entry point for Knowledge Graph. |
| Graph Types | [`lib/knowledge-graph/types.ts`](file://<repo-root>/lib/knowledge-graph/types.ts) | Defines Document, Entity, Node, Edge, and Search interfaces. |
| Indexer | [`lib/knowledge-graph/indexer.ts`](file://<repo-root>/lib/knowledge-graph/indexer.ts) | `collectSourceDocuments()`, collects documents from chats, code, docs, commits. |
| Entity Extractor | [`lib/knowledge-graph/extractor.ts`](file://<repo-root>/lib/knowledge-graph/extractor.ts) | `extractEntities()`, extracts entities using heuristics or LLM assistance. |
| Graph Builder | [`lib/knowledge-graph/builder.ts`](file://<repo-root>/lib/knowledge-graph/builder.ts) | `buildKnowledgeGraph()`, builds graph structures, deduplicates nodes, and creates edges. |
| Vault Persistence | [`lib/knowledge-graph/vault.ts`](file://<repo-root>/lib/knowledge-graph/vault.ts) | `readVault()`, `writeVaultNode()`, reads and writes Obsidian-compatible Markdown vault files. |
| Search Engine | [`lib/knowledge-graph/search.ts`](file://<repo-root>/lib/knowledge-graph/search.ts) | `searchGraph()`, search engine ranking entities and vault notes. |
| Entity Colors | [`lib/knowledge-graph/colors.ts`](file://<repo-root>/lib/knowledge-graph/colors.ts) | `ENTITY_COLORS`, defines entity color maps for canvas rendering. |
| Graph Workspace UI | [`components/KnowledgeGraphApp.tsx`](file://<repo-root>/components/KnowledgeGraphApp.tsx) | Workspace controller for the Knowledge Graph page. |
| Canvas 2D View | [`components/KnowledgeGraphView2D.tsx`](file://<repo-root>/components/KnowledgeGraphView2D.tsx) | HTML5 2D Canvas graph renderer component. |
| Obsidian Skills | [`lib/obsidian-skills.ts`](../../lib/obsidian-skills.ts), [`scripts/obsidian-skills/`](../../scripts/obsidian-skills/README.md) | Attaches the vendored kepano/obsidian-skills to opted-in agent sessions. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify the Obsidian skills bundle and wiring
bun run verify:obsidian-skills

# 3. Test Knowledge Graph UI in Electron Dev
bun run electron:dev
```
