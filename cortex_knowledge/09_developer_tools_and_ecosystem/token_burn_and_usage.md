# Token Burn, Pricing & Usage Analytics Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[local_engines]]  
> **Tags**: `#tools/usage` `#tools/metrics` `#token-burn` `#pricing`

## 1. Overview & Purpose
The **Token Burn & Usage Analytics** module is responsible for scanning, tracking, calculating token consumption (Input Tokens, Output Tokens, Reasoning Tokens), and estimating financial costs (USD Cost) across all conversation turns from local Provider CLIs.

The module provides a detailed Analytics Dashboard ([`components/UsageView.tsx`](file://<repo-root>/components/UsageView.tsx)), monitors account quota limits, analyzes session-level metrics, and maintains atomic incremental scan caches to eliminate performance overhead.

---

## 2. Usage Scanning & Aggregation Flow

```mermaid
flowchart TD
    subgraph Stores["Provider Transcript Stores"]
        ClaudeStore["~/.claude/projects/ (Claude Usage Events)"]
        CodexStore["~/.codex/sessions/ (Codex Rollout Events)"]
        AGYStore["~/.gemini/antigravity/ (AGY Quota & Usage)"]
    end

    subgraph Scanners["Scanner & Incremental Cache Layer (lib/usage/)"]
        ClaudeScanner["claude-scanner.ts"]
        CodexScanner["codex-scanner.ts"]
        AGYScanner["antigravity-scanner.ts"]
        UsageCache["cache.ts (Versioned Incremental Scan Cache)"]
    end

    subgraph PricingEngine["Pricing & Aggregator Engine"]
        PricingTable["pricing.ts (Model Pricing Table & Token Cost)"]
        Aggregator["aggregate.ts (Group, Filter & Calculate Totals)"]
    end

    subgraph UIandAPI["UI & API Layer"]
        UsageAPI["app/api/usage/route.ts"]
        UsageDashboard["components/UsageView.tsx (Charts & Drill-down)"]
    end

    ClaudeStore --> ClaudeScanner
    CodexStore --> CodexScanner
    AGYStore --> AGYScanner
    
    ClaudeScanner --> UsageCache
    CodexScanner --> UsageCache
    AGYScanner --> UsageCache
    
    UsageCache --> Aggregator
    PricingTable --> Aggregator
    Aggregator --> UsageAPI
    UsageAPI --> UsageDashboard
```

---

## 3. Key Technical Details

1. **Incremental Scan Cache (`lib/usage/cache.ts`)**:
   - Parsing hundreds of MBs of JSONL transcript files can be resource-intensive. Cortex maintains an atomic incremental scan cache.
   - When new turns execute, the scanner reads only unparsed byte offsets based on file modification timestamps and size boundaries.

2. **Pricing Engine (`lib/usage/pricing.ts`)**:
   - The pricing table stores exact per-token rates (Input, Output, Cache Read, Cache Write) for models including Claude 3.5 Sonnet, Claude 3.5 Haiku, GPT-4o, o1, o3-mini, Gemini 1.5 Pro, Gemini 2.0 Flash...
   - Automatically falls back to pricing for equivalent models if an unlisted model name is encountered.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Usage Subsystem Entry | [`lib/usage/index.ts`](file://<repo-root>/lib/usage/index.ts) | `getUsageSummary()`, primary entry point for querying and calculating usage. |
| Usage Types | [`lib/usage/types.ts`](file://<repo-root>/lib/usage/types.ts) | Defines Usage, Quota, and Summary interfaces. |
| Claude Scanner | [`lib/usage/claude-scanner.ts`](file://<repo-root>/lib/usage/claude-scanner.ts) | `scanClaudeUsage()`, scans usage events from Claude Code transcripts. |
| Codex Scanner | [`lib/usage/codex-scanner.ts`](file://<repo-root>/lib/usage/codex-scanner.ts) | `scanCodexUsage()`, scans and de-duplicates usage events from Codex rollouts. |
| Antigravity Scanner | [`lib/usage/antigravity-scanner.ts`](file://<repo-root>/lib/usage/antigravity-scanner.ts) | `scanAntigravityUsage()`, scans usage and estimates rolling quotas for Antigravity. |
| Usage Aggregator | [`lib/usage/aggregate.ts`](file://<repo-root>/lib/usage/aggregate.ts) | `aggregateUsage()`, filters, groups, and calculates total costs and charts. |
| Pricing Table | [`lib/usage/pricing.ts`](file://<repo-root>/lib/usage/pricing.ts) | `calculateCost()`, model pricing tables and cost calculation formulas. |
| Incremental Cache | [`lib/usage/cache.ts`](file://<repo-root>/lib/usage/cache.ts) | `getUsageCache()`, atomic incremental scan cache for transcripts. |
| Quota Lookup | [`lib/usage/quota.ts`](file://<repo-root>/lib/usage/quota.ts) | `getQuotaInfo()`, queries and caches short-lived provider quota data. |
| Usage Dashboard UI | [`components/UsageView.tsx`](file://<repo-root>/components/UsageView.tsx) | `UsageView`, renders token, cost, and drill-down charts. |

---

## 5. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Test production build compiling Usage Dashboard
bun run build
```
