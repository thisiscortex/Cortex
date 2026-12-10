# Multi-LLM Council Mode & Blind Ranking Architecture

> **Wikilinks**: [[INDEX]] | [[local_engines]] | [[architecture_and_runtime]]  
> **Tags**: `#council/multi-llm` `#council/ranking` `#council/synthesis` `#local-only`

## 1. Overview & Purpose
**Council Mode** is a multi-LLM consensus feature enabling users to submit a complex prompt and fan-out execution in parallel across all 6 installed Local Provider Engines (`claude`, `codex`, `local`, `antigravity`, `grok`, `kimi`).

Execution proceeds through 3 independent stages: parallel response generation -> peer blind ranking -> Chairman synthesis of the optimal final response accompanied by an aggregate Leaderboard. Council Mode operates **Local-Only & Sessionless**, requiring no OpenRouter or remote middleware APIs.

---

## 2. Three-Stage Council Workflow

```mermaid
flowchart TD
    subgraph QueryInput["User Query Input"]
        Query["User Query: Design a high-performance Caching System for Node.js"]
    end

    subgraph Stage1["Stage 1: Parallel Fan-Out Generation"]
        Query --> FanOut["Fan-out in parallel to all installed Local Engines"]
        FanOut --> R1["Claude Answer (Anonymized Model A)"]
        FanOut --> R2["Codex Answer (Anonymized Model B)"]
        FanOut --> R3["Antigravity Answer (Anonymized Model C)"]
    end

    subgraph Stage2["Stage 2: Peer Blind Ranking"]
        R1 --> BlindRank["Engines anonymously evaluate & rank peer responses"]
        R2 --> BlindRank
        R3 --> BlindRank
        BlindRank --> Leaderboard["Aggregate Leaderboard scoring calculation"]
    end

    subgraph Stage3["Stage 3: Chairman Synthesis"]
        Leaderboard --> Chairman["Chairman LLM (Synthesize Final Consensus Answer)"]
        Chairman --> FinalOutput["Render synthesized response & Leaderboard UI"]
    end
```

---

## 3. Key Technical Implementation Details

1. **Sessionless One-Shot Execution**:
   - Each stage invokes `getEngine(kind).runTurn` in one-shot sessionless mode, avoiding cluttering main conversation project session lists.

2. **Anonymization & Blind Evaluation**:
   - During Stage 2, member engine identities are replaced with anonymized labels (e.g. `Model A`, `Model B`, `Model C`).
   - Models remain unaware of response authorship, ensuring unbiased scoring.
   - Only when the `stage2_done` event fires does the `labelToMemberId` mapping reach the client to reveal true engine identities on the Leaderboard.

3. **Stream Abort Signal Handling**:
   - If a client disconnects or aborts the NDJSON stream, [`app/api/council/route.ts`](file://<repo-root>/app/api/council/route.ts) emits abort signals to terminate in-flight parallel turns across all member engines.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Council Workspace UI | [`components/CouncilView.tsx`](file://<repo-root>/components/CouncilView.tsx) | `CouncilView`, renders 3 Council stages and Leaderboard UI. |
| Council App Page | [`app/council/page.tsx`](file://<repo-root>/app/council/page.tsx) | Full-page route `/council` for Council View. |
| Council API Route | [`app/api/council/route.ts`](file://<repo-root>/app/api/council/route.ts) | HTTP POST endpoint orchestrating NDJSON streams. |
| Council Types | [`lib/council/types.ts`](file://<repo-root>/lib/council/types.ts) | `CouncilStreamEvent`, defines `roster`, `stage1`, `stage2`, `stage3`, `done` events. |
| Council Config | [`lib/council/config.ts`](file://<repo-root>/lib/council/config.ts) | `getCouncilRoster()`, roster resolution and council member configuration. |

---

## 5. Council from a normal chat session

- Any provider chat can call the `council_run` Cortex tool (e.g. "ask the council for the top 10 keywords and synthesize the best"). A message that contains the word "council" gets a per-turn hint naming the tool (`lib/cortex-skills/council-intent.ts`), because Codex's exec harness does not show tool descriptions unless the model searches for them. With no `members` every connected provider sits on the council; the asking chat's provider (from `activeTurnSnapshot(turnId)`) always sits on it and **chairs** it unless `chairman` names another (`resolveCouncilRoster(selection, { sessionProvider })`).
- The run still needs the mandatory approval card; the agent polls `council_operation_status` until a terminal state.
- On `succeeded` the status result carries `ui: { uri: 'ui://cortex/council/<id>', html }`; `scripts/cortex-mcp/core-tools.mjs` lifts it into an MCP-UI resource block, which the chat renders like the Council page: member answers as tabs, the ranking leaderboard with folded critiques, and a collapsed Mermaid flow (`lib/council/ui.ts`). The chairman's synthesis is the chat reply, not part of the page; texts are capped because the Claude CLI flattens page HTML into the model's context. Mermaid is served by `/api/mcp-ui/vendor/mermaid` (packaged copy in `standalone/mcp-ui-assets/`).

## 6. Streaming Event Protocol (NDJSON)

- `roster`: Declares participating council engines.
- `stage1_delta` / `stage1_done`: Streams text responses for each council member.
- `stage2_delta` / `stage2_done`: Delivers blind ranking scores and decodes `labelToMemberId`.
- `stage3_delta` / `stage3_done`: Streams the final synthesized Chairman response.
- `done`: Concludes Council Mode execution.

---

## 7. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Test Council View UI and streaming flow
bun run build
```
