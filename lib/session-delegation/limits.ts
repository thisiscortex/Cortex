/**
 * One place for every delegation bound. The MCP tool schema
 * (scripts/cortex-mcp/session-delegation-tools.mjs) is plain ESM outside the
 * Next bundle and cannot import this file, so scripts/verify-session-delegation.ts
 * parses that schema and fails when its numbers drift from these.
 */
export const DELEGATION_LIMITS = {
  /** Tasks in one `session_delegate_start` call. */
  maxTasksPerBatch: 10,
  /** Provider processes running at once on one delegation level (see slots.ts). */
  maxConcurrentPerLevel: 3,
  /**
   * How many levels of subagents may exist below the parent turn. The parent is
   * level 0, its tasks are level 1, and a level-1 task may delegate once more
   * (level 2). A level-2 task cannot delegate, which bounds the whole tree.
   */
  maxDepth: 2,
  /** Every task of every batch started below one parent turn, however deep. */
  maxTasksPerTree: 25,
  maxPromptChars: 20_000,
  /** Largest `session_delegate_start` request body. 10 prompts of 20,000 characters. */
  maxRequestBytes: 768 * 1024,
  /** Stored final answer per task. */
  maxAnswerChars: 16_000,
  /** One MCP response, including its JSON envelope. */
  maxResponseBytes: 128 * 1024,
  /** Share of a response that task answers may use when a batch is read whole. */
  answerBudgetBytes: 96 * 1024,
  /** Smallest per-answer share, so a large batch still returns something readable. */
  minAnswerBytes: 4 * 1024,
  /** Receipts stay readable (and idempotent) this long after the batch ends. */
  retentionMs: 7 * 24 * 60 * 60_000,
  maxBatches: 128,
} as const;
