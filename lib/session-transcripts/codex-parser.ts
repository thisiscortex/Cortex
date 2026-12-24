/**
 * Pure Codex rollout normalizer.
 *
 * This module deliberately knows nothing about where transcript lines came
 * from or where normalized data will be stored.  File access, compressed
 * input, cache/revision handling, title databases, project discovery,
 * attachment parsing, change summaries, and MCP-UI materialization belong to
 * the host that calls this normalizer.
 */

/**
 * Codex's `request_user_input_async` returns `{accepted:true}` immediately and
 * expects the answer later as an ordinary user message. App-server reports it
 * as an `agentMessage` item with `delivery: 'async'` and structured `questions`;
 * the rollout records the function call. Both normalize here, so the live turn
 * and a reread transcript present the same thing.
 */
export const CODEX_ASYNC_QUESTION_TOOL = 'request_user_input_async';

export interface CodexAsyncQuestionInput {
  questions: { question: string; multiSelect: boolean; options: { label: string }[] }[];
  delivery: 'async';
}

export type CodexAsyncQuestionPresentation =
  | { kind: 'question'; input: CodexAsyncQuestionInput }
  | { kind: 'text'; text: string };

/** Choices become a selectable card. A question without choices stays readable text. */
export function codexAsyncQuestionPresentation(raw: unknown): CodexAsyncQuestionPresentation | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const parsed: { title: string; options: string[] }[] = [];
  for (const item of raw) {
    const title = item && typeof item === 'object' ? (item as { title?: unknown }).title : undefined;
    if (typeof title !== 'string' || !title.trim()) return null;
    const options = (item as { options?: unknown }).options;
    parsed.push({
      title,
      options: Array.isArray(options)
        ? options.filter((option): option is string => typeof option === 'string' && !!option.trim())
        : [],
    });
  }
  if (parsed.every((question) => question.options.length > 0)) {
    return {
      kind: 'question',
      input: {
        delivery: 'async',
        questions: parsed.map((question) => ({
          question: question.title,
          multiSelect: false,
          options: question.options.map((label) => ({ label })),
        })),
      },
    };
  }
  return {
    kind: 'text',
    text: parsed
      .map((question) => [question.title, ...question.options.map((option) => `- ${option}`)].join('\n'))
      .join('\n\n'),
  };
}

/** Reads the rollout's function-call arguments. Malformed input stays an opaque tool card. */
export function codexAsyncQuestionFromArguments(args: unknown): CodexAsyncQuestionPresentation | null {
  let value = args;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object'
    ? codexAsyncQuestionPresentation((value as { questions?: unknown }).questions)
    : null;
}

export interface CodexParserImage {
  name: string;
  url: string;
  /** Output of an image generation call, as opposed to an image the model viewed. */
  generated?: boolean;
}

/**
 * Legacy-compatible tool presentation. Provider call identity is deliberately
 * not exposed here; if paging later needs identity, carry it in separate page
 * metadata rather than adding a field to the rendered tool.
 */
export interface CodexParserToolUse {
  name: string;
  input: unknown;
  /** Compile-time guard for callers; the legacy-compatible output has no id. */
  id?: never;
  /** Host-supplied MCP-UI intent. The parser never materializes this value. */
  ui?: unknown;
}

export interface CodexParserUsageTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheWrite: number;
  total: number;
}

export interface CodexParserUsage {
  model?: string;
  tokens: CodexParserUsageTokens;
  costUsd: number | null;
  unpricedTokens?: number;
  estimated?: boolean;
}

export interface CodexParserChangeSummary {
  baselineId: string;
  scope?: 'turn' | 'chat';
  createdAt: string;
  repoRoot: string;
  branch: string;
  head: string | null;
  summary: {
    files: number;
    additions: number;
    deletions: number;
  };
  files: Array<{
    path: string;
    oldPath?: string;
    status: string;
    additions: number;
    deletions: number;
    binary?: boolean;
    diff?: string;
  }>;
  undone?: boolean;
}

export interface CodexParserMessage {
  role: 'user' | 'assistant';
  text: string;
  model?: string;
  toolUses?: CodexParserToolUse[];
  images?: CodexParserImage[];
  files?: CodexParserFile[];
  changeSummary?: CodexParserChangeSummary;
  usage?: CodexParserUsage;
  thinking?: string;
  phase?: string;
  subagentEvent?: { kind: 'new_task' | 'message_sent' | 'message_received' | 'spawned' | 'waiting' | 'completed' | 'failed'; agentId: string; text: string; encrypted?: boolean; result?: string };
  timestamp?: string | number;
}

export interface CodexParserContextUsage {
  usedTokens: number;
  limitTokens: number;
}

export interface CodexParserProject {
  slug: string;
  label: string;
}

export interface CodexParserFile {
  name: string;
  path: string;
}

export interface CodexParserAttachmentResult {
  text: string;
  images?: readonly CodexParserImage[];
  files?: readonly CodexParserFile[];
}

export interface CodexParserProjectContext {
  cwd: string;
  sessionId: string | null;
  now?: string | number;
}

export interface CodexParserHookContext {
  entry: unknown;
  sessionId: string | null;
  cwd: string | null;
  now?: string | number;
}

export interface CodexParserChangeSummaryContext {
  sessionId: string | null;
  cwd: string | null;
  effectiveCwd: string | null;
  now?: string | number;
}

export interface CodexParserMcpContext {
  messages: readonly CodexParserMessage[];
  sessionId: string | null;
  cwd: string | null;
  now?: string | number;
}

export interface CodexParserMcpIntent {
  /** The event was recognized and consumed even when it has no UI resource. */
  handled?: boolean;
  ui?: unknown;
}

export interface CodexParserHooks {
  /** Resolve the visible first user message into the UI title. */
  titleResolver?: (
    text: string,
    maxLength: number,
    context: CodexParserHookContext,
  ) => string | null | undefined;
  /** Parse host-owned attachment preambles without touching the filesystem. */
  parseAttachments?: (
    text: string,
    context: CodexParserHookContext,
  ) => CodexParserAttachmentResult;
  /** Resolve a project from an already observed cwd. This hook may do IO. */
  projectResolver?: (
    cwd: string,
    context: CodexParserProjectContext,
  ) => CodexParserProject | null | undefined;
  /** Supply the cwd used only for project resolution when the rollout omits it. */
  defaultCwd?: string | (() => string | null | undefined);
  /** Add host-owned change summaries after all transcript messages are known. */
  changeSummaryPolicy?: (
    messages: readonly CodexParserMessage[],
    context: CodexParserChangeSummaryContext,
  ) => readonly CodexParserMessage[] | void;
  /** Convert an MCP result event into an intent; never materialize/cache it here. */
  mcpUiResourceIntent?: (
    entry: unknown,
    context: CodexParserMcpContext,
  ) => CodexParserMcpIntent | null | undefined;
  /** Convert a page found in printed tool output; never cache it here either. */
  mcpUiHostFactIntent?: (fact: CodexParserMcpUiHostFact) => CodexParserMcpIntent | null | undefined;
  /** Host-specific filtering, such as browser-memory/delegation wrappers. */
  userTextTransform?: (
    text: string,
    context: CodexParserHookContext,
  ) => string | null | undefined;
  /** Host-specific assistant text presentation, kept outside the normalizer. */
  assistantTextTransform?: (
    text: string,
    context: CodexParserHookContext,
  ) => string;
  /** Keep local-file URL policy outside transcript parsing when required. */
  imageUrlResolver?: (
    value: string,
    context: CodexParserHookContext,
  ) => string;
  /** Pricing is deliberately host-owned; the pure fallback leaves cost unknown. */
  usageResolver?: (
    usage: unknown,
    model: string,
    context: CodexParserHookContext,
  ) => CodexParserUsage | null | undefined;
  /** A deterministic clock lets host policies attach timestamps without global IO. */
  now?: () => string | number;
}

export interface CodexParsedTranscript {
  sessionId: string | null;
  cwd: string | null;
  derivedTitle: string | null;
  messages: CodexParserMessage[];
  contextUsage: CodexParserContextUsage | null;
  activeTurn: boolean;
  openTurnIds: string[];
  project: CodexParserProject | null;
}

export interface CodexLineSource {
  /** Returns a fresh iterable of complete, already-decoded JSONL records. */
  lines(): Iterable<string>;
}

/** A complete JSONL record plus stable source coordinates for paged reads. */
export interface CodexLineRecord {
  readonly line: string;
  readonly startByte: number;
  readonly endByte: number;
  readonly recordOrdinal: number;
}

export interface CodexRecordSource {
  /** Returns a fresh sequence of complete records with monotonically increasing ordinals. */
  records(): Iterable<CodexLineRecord>;
}

export interface CodexParserMessageProvenance {
  readonly startByte: number;
  readonly endByte: number;
  readonly recordOrdinal: number;
  readonly eventIdentity: string;
  readonly turnIdentity: string | null;
  readonly emissionOrdinal: number;
}

/**
 * A bounded opaque candidate the host may materialize. It is not a rendered UI
 * value, cache reference, callback, raw JSONL record, or filesystem authority.
 */
export interface CodexParserMcpUiHostFact {
  readonly type: 'mcp_ui';
  readonly content: string | readonly unknown[];
}

export interface CodexParserProvenanceOperation {
  readonly type: 'append' | 'update';
  readonly messageIndex: number;
  readonly source: CodexParserMessageProvenance;
  readonly hostFact?: CodexParserMcpUiHostFact;
}

export interface CodexParsedTranscriptWithProvenance extends CodexParsedTranscript {
  readonly operations: readonly CodexParserProvenanceOperation[];
}

interface ReasoningSummary {
  text: string;
  source: 'event' | 'summary';
}

interface ReasoningTurnCursor {
  currentKey: string;
  legacyOrdinal: number;
}

type RecordLike = Record<string, any>;

interface CodexIncrementalMessageEntry {
  message: CodexParserMessage;
  reasoningKey?: string;
}

interface CodexIncrementalOperation {
  type: 'append' | 'update';
  target: CodexIncrementalMessageEntry;
  source: CodexParserMessageProvenance;
  hostFact?: CodexParserMcpUiHostFact;
}

interface CodexIncrementalReasoningState {
  eventCount: number;
  summaryCount: number;
  keptSummaries: CodexIncrementalMessageEntry[];
}

/**
 * Worker-owned append state. It intentionally contains no filesystem path,
 * raw JSONL line, host callback, or credential and is never sent to Next.
 */
export interface CodexIncrementalTranscriptState {
  cwd: string | null;
  sessionId: string | null;
  derivedTitle: string | null;
  model: string | null;
  activeTurnIds: Set<string>;
  legacyTurnActive: boolean;
  latestStartedTurnId: string | null | undefined;
  lastAssistant: CodexIncrementalMessageEntry | null;
  previousTokenCountSignature: string | null;
  contextUsage: CodexParserContextUsage | null;
  entries: CodexIncrementalMessageEntry[];
  operations: CodexIncrementalOperation[];
  seen: Map<string, CodexIncrementalMessageEntry[]>;
  reasoningTurnCursor: ReasoningTurnCursor;
  reasoning: Map<string, CodexIncrementalReasoningState>;
  emissionOrdinals: Map<number, number>;
}

const CODEX_ATTACHMENT_PREAMBLE = /^#[ \t]*Files mentioned by the user:/;
const CODEX_REQUEST_HEADING = /^##[ \t]*My request(?:[ \t]+for[ \t]+[^\n:]{1,40})?:[ \t]*$/m;
const WHATSAPP_PROMPT_PREFIX =
  /^You are a friendly and helpful support assistant[\s\S]*?\n\nUser message:\n/;
const CODEX_CONTEXT_BLOCK =
  /^(?:<(environment_context|recommended_plugins|turn_aborted|jarvis_live_record)>[\s\S]*?<\/\1>|# AGENTS\.md instructions(?: for[^\r\n]*)?(?:\r?\n)+\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>)\s*/;

export function createCodexIncrementalTranscriptState(): CodexIncrementalTranscriptState {
  return {
    cwd: null,
    sessionId: null,
    derivedTitle: null,
    model: null,
    activeTurnIds: new Set(),
    legacyTurnActive: false,
    latestStartedTurnId: undefined,
    lastAssistant: null,
    previousTokenCountSignature: null,
    contextUsage: null,
    entries: [],
    operations: [],
    seen: new Map(),
    reasoningTurnCursor: createReasoningTurnCursor(),
    reasoning: new Map(),
    emissionOrdinals: new Map(),
  };
}

/** Clone before reading an append so a rewrite/cancel cannot corrupt the last-good cache entry. */
export function cloneCodexIncrementalTranscriptState(
  state: CodexIncrementalTranscriptState,
): CodexIncrementalTranscriptState {
  return structuredClone(state);
}

function incrementalProvenance(
  state: CodexIncrementalTranscriptState,
  entry: RecordLike,
  record: CodexLineRecord,
): CodexParserMessageProvenance {
  return provenanceFor(entry, record, state.emissionOrdinals);
}

function appendIncrementalEntry(
  state: CodexIncrementalTranscriptState,
  message: CodexParserMessage,
  entry: RecordLike,
  record: CodexLineRecord,
  reasoningKey?: string,
): CodexIncrementalMessageEntry {
  const target: CodexIncrementalMessageEntry = { message, ...(reasoningKey ? { reasoningKey } : {}) };
  state.entries.push(target);
  state.operations.push({ type: 'append', target, source: incrementalProvenance(state, entry, record) });
  if (message.role === 'assistant') state.lastAssistant = target;
  return target;
}

function removeIncrementalEntry(
  state: CodexIncrementalTranscriptState,
  target: CodexIncrementalMessageEntry,
): void {
  const index = state.entries.indexOf(target);
  if (index < 0) return;
  state.entries.splice(index, 1);
  state.operations = state.operations.filter((operation) => operation.target !== target);
  if (state.lastAssistant !== target) return;
  state.lastAssistant = null;
  for (let cursor = state.entries.length - 1; cursor >= 0; cursor -= 1) {
    if (state.entries[cursor].message.role === 'assistant') {
      state.lastAssistant = state.entries[cursor];
      break;
    }
  }
}

/** Advance only with newly completed records; the worker owns offsets and decoder remainder. */
export function advanceCodexIncrementalTranscriptState(
  state: CodexIncrementalTranscriptState,
  records: Iterable<CodexLineRecord>,
): void {
  for (const record of records) {
    if (!record.line.trim()) continue;
    const entry = parseRecord(record.line);
    if (!entry) continue;

    const reasoningTurnKey = reasoningTurnKeyForEntry(entry, state.reasoningTurnCursor);
    const payload = isRecord(entry.payload) ? entry.payload : entry;
    const type = String(payload.type || entry.type || '');
    state.cwd = state.cwd || stringValue(payload.cwd) || stringValue(entry.cwd);
    // Muse repair can explicitly lack historical model evidence; do not inherit
    // a previous turn's model into that message, reasoning or usage backfill.
    state.model = payload.cortex_model_unknown === true ? null : normalizeModel(modelFromPayload(payload)) || state.model;
    state.sessionId = state.sessionId
      || stringValue(payload.session_id)
      || stringValue(payload.sessionId)
      || sessionIdFromEvent(entry)
      || stringValue(entry.session_id)
      || stringValue(entry.sessionId);
    const hookContext = { entry, sessionId: state.sessionId, cwd: state.cwd } satisfies CodexParserHookContext;

    if (entry.type === 'event_msg') {
      const turnId = stringValue(payload.turn_id) || stringValue(payload.turnId);
      if (type === 'task_started') {
        if (turnId) {
          state.activeTurnIds.add(turnId);
          state.latestStartedTurnId = turnId;
        } else {
          state.legacyTurnActive = true;
          state.latestStartedTurnId = null;
        }
      } else if (type === 'task_complete' || type === 'turn_aborted') {
        if (!turnId || state.latestStartedTurnId === turnId) {
          state.activeTurnIds.clear();
          state.legacyTurnActive = false;
          state.latestStartedTurnId = undefined;
        } else {
          state.activeTurnIds.delete(turnId);
        }
        if (type === 'turn_aborted') {
          const previousAssistant = state.lastAssistant;
          appendIncrementalEntry(state, {
            role: 'assistant',
            text: '',
            model: state.model || undefined,
            phase: 'turn_interrupted',
            timestamp: entry.timestamp || payload.timestamp,
          }, entry, record);
          state.lastAssistant = previousAssistant;
        }
      }
    }

    const summaries = reasoningSummariesFromEvent(entry);
    if (summaries.length) {
      for (const summary of summaries) {
        const countKey = reasoningCountKey(reasoningTurnKey, summary.text);
        const counts = state.reasoning.get(countKey) || { eventCount: 0, summaryCount: 0, keptSummaries: [] };
        if (summary.source === 'event') {
          counts.eventCount += 1;
          const superseded = counts.keptSummaries.shift();
          if (superseded) removeIncrementalEntry(state, superseded);
          appendIncrementalEntry(state, {
            role: 'assistant',
            text: '',
            model: state.model || undefined,
            thinking: summary.text,
            phase: 'commentary',
            timestamp: entry.timestamp || payload.timestamp,
          }, entry, record, countKey);
        } else {
          counts.summaryCount += 1;
          if (counts.summaryCount > counts.eventCount) {
            counts.keptSummaries.push(appendIncrementalEntry(state, {
              role: 'assistant',
              text: '',
              model: state.model || undefined,
              thinking: summary.text,
              phase: 'commentary',
              timestamp: entry.timestamp || payload.timestamp,
            }, entry, record, countKey));
          }
        }
        state.reasoning.set(countKey, counts);
      }
      continue;
    }

    if (entry.type === 'event_msg' && type === 'token_count') {
      const providerContextUsage = codexContextUsage(payload.info);
      if (providerContextUsage) state.contextUsage = providerContextUsage;
      const usage = payload.info?.last_token_usage;
      const signature = tokenCountSignature(usage, payload.info?.total_token_usage);
      if (usage && typeof usage === 'object' && signature !== state.previousTokenCountSignature && state.lastAssistant) {
        state.previousTokenCountSignature = signature;
        const observedModel = state.model || normalizeModel(modelFromPayload(payload)) || undefined;
        const resolved = fallbackUsage(usage, observedModel || 'unknown-codex-model');
        if (resolved) {
          state.lastAssistant.message = {
            ...state.lastAssistant.message,
            model: state.lastAssistant.message.model || observedModel,
            usage: resolved,
          };
          state.operations.push({ type: 'update', target: state.lastAssistant, source: incrementalProvenance(state, entry, record) });
        }
      } else {
        state.previousTokenCountSignature = signature;
      }
      continue;
    }

    if (isMcpToolCallEnd(entry)) {
      const hostFact = mcpUiHostFact(entry);
      let target: CodexIncrementalMessageEntry | null = null;
      for (let index = state.entries.length - 1; index >= 0; index -= 1) {
        if (state.entries[index].message.toolUses?.length) {
          target = state.entries[index];
          break;
        }
      }
      if (target && hostFact) {
        state.operations.push({ type: 'update', target, source: incrementalProvenance(state, entry, record), hostFact });
      }
      continue;
    }

    for (const [position, hostFact] of mcpUiFactsFromToolOutput(entry).entries()) {
      const toolRows = state.entries.filter((candidate) => candidate.message.toolUses?.length);
      const target = toolRows[toolRows.length - 1 - position];
      if (target) state.operations.push({ type: 'update', target, source: incrementalProvenance(state, entry, record), hostFact });
    }

    const message = messageFromEvent(entry, state.model || undefined, {}, hookContext);
    if (!message) continue;
    const key = messageDedupeKey(message);
    const hash = compactDedupeHash(key);
    const bucket = state.seen.get(hash) || [];
    if (bucket.some((candidate) => messageDedupeKey(candidate.message) === key)) continue;
    if (message.role === 'user' && !state.derivedTitle && message.text) {
      state.derivedTitle = defaultTitleFromUserText(message.text, 60);
    }
    const target = appendIncrementalEntry(state, message, entry, record);
    bucket.push(target);
    state.seen.set(hash, bucket);
  }
}

function compactDedupeHash(value: string): string {
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193) >>> 0;
    right = Math.imul(right ^ code, 0x85ebca6b) >>> 0;
  }
  return `${value.length}:${left.toString(16)}:${right.toString(16)}`;
}

export function snapshotCodexIncrementalTranscriptState(
  state: CodexIncrementalTranscriptState,
): CodexParsedTranscriptWithProvenance {
  const messageIndexes = new Map(state.entries.map((entry, index) => [entry, index]));
  return {
    sessionId: state.sessionId,
    cwd: state.cwd,
    derivedTitle: state.derivedTitle,
    messages: state.entries.map((entry) => entry.message),
    contextUsage: state.contextUsage,
    activeTurn: state.legacyTurnActive || state.activeTurnIds.size > 0,
    openTurnIds: [...state.activeTurnIds],
    project: null,
    operations: state.operations.flatMap((operation) => {
      const messageIndex = messageIndexes.get(operation.target);
      if (messageIndex === undefined) return [];
      return [{
        type: operation.type,
        messageIndex,
        source: operation.source,
        ...(operation.hostFact ? { hostFact: operation.hostFact } : {}),
      } satisfies CodexParserProvenanceOperation];
    }),
  };
}

/**
 * A line parsed once and shared by both passes. Array-backed callers parse a
 * single time; generator-backed callers parse per iteration exactly as before
 * (the fd-backed reader in `codex.ts` streams multi-hundred-megabyte inputs
 * that must never be materialized twice).
 */
interface ParsedRecordItem {
  readonly entry: RecordLike | null;
  readonly record: CodexLineRecord;
}

function toParsedItem(record: CodexLineRecord): ParsedRecordItem {
  if (!record.line.trim()) return { entry: null, record };
  return { entry: parseRecord(record.line), record };
}

function* parsedRecordItems(records: Iterable<CodexLineRecord>): Iterable<ParsedRecordItem> {
  for (const record of records) yield toParsedItem(record);
}

/** Single-parse variant for callers that already hold every line in memory. */
function parseRecordItemsArray(records: Iterable<CodexLineRecord>): ParsedRecordItem[] {
  const out: ParsedRecordItem[] = [];
  for (const record of records) out.push(toParsedItem(record));
  return out;
}

/** Normalize JSONL Codex events. This function performs no filesystem or process IO. */
export function normalizeCodexTranscriptLines(
  lines: readonly string[],
  hooks: CodexParserHooks = {},
): CodexParsedTranscript {
  // The array is already in memory: parse each line once and share the
  // result between the counting pass and the emitting pass.
  const parsed = parseRecordItemsArray(syntheticRecords(lines));
  const canonicalReasoningCounts = collectAgentReasoningCountsByTurn(parsed);
  return normalizeCodexTranscriptPass(parsed, hooks, canonicalReasoningCounts);
}

/**
 * Normalizes a re-iterable complete-line source in two passes. The first pass
 * retains only reasoning dedup counts; the second emits normalized records.
 * Byte decoding, incomplete records and file IO belong to the caller.
 */
export function normalizeCodexTranscriptSource(
  source: CodexLineSource,
  hooks: CodexParserHooks = {},
): CodexParsedTranscript {
  const canonicalReasoningCounts = collectAgentReasoningCountsByTurn(
    parsedRecordItems(syntheticRecords(source.lines())),
  );
  return normalizeCodexTranscriptPass(
    parsedRecordItems(syntheticRecords(source.lines())),
    hooks,
    canonicalReasoningCounts,
  );
}

/**
 * Additive page-parser entrypoint. Legacy callers keep `messages` without IDs;
 * paged callers receive source provenance as a sidecar for append/update rows.
 */
export function normalizeCodexTranscriptRecordSource(
  source: CodexRecordSource,
  hooks: CodexParserHooks = {},
  options: { withProvenance?: boolean } = {},
): CodexParsedTranscriptWithProvenance {
  if (hooks.changeSummaryPolicy) {
    throw new Error('Provenance parsing cannot materialize host change summaries inside the worker.');
  }
  const withProvenance = options.withProvenance ?? true;
  const operations: CodexParserProvenanceOperation[] = [];
  const emissionOrdinals = new Map<number, number>();
  const collector: ParserProvenanceCollector | undefined = withProvenance
    ? {
        append: (messageIndex, entry, record) => {
          operations.push({
            type: 'append',
            messageIndex,
            source: provenanceFor(entry, record, emissionOrdinals),
          });
        },
        update: (messageIndex, entry, record, hostFact) => {
          operations.push({
            type: 'update',
            messageIndex,
            source: provenanceFor(entry, record, emissionOrdinals),
            ...(hostFact ? { hostFact } : {}),
          });
        },
      }
    : undefined;
  // Parse once up front. The second iteration is a deliberate drain: the
  // transcript worker counts source passes to detect mid-read rewrites, so
  // the two-pass contract stays even though no second parse happens.
  const parsed = parseRecordItemsArray(source.records());
  for (const _ of source.records()) {
    // Drained to preserve the two-pass read contract; see above.
  }
  const canonicalReasoningCounts = collectAgentReasoningCountsByTurn(parsed);
  const normalized = normalizeCodexTranscriptPass(parsed, hooks, canonicalReasoningCounts, collector);
  return { ...normalized, operations };
}

interface ParserProvenanceCollector {
  append(messageIndex: number, entry: RecordLike, record: CodexLineRecord): void;
  update(
    messageIndex: number,
    entry: RecordLike,
    record: CodexLineRecord,
    hostFact?: CodexParserMcpUiHostFact,
  ): void;
}

function* syntheticRecords(lines: Iterable<string>): Iterable<CodexLineRecord> {
  let recordOrdinal = 0;
  for (const line of lines) {
    // The line-only facade emits no provenance. Encoding every complete line
    // just to compute unused byte positions duplicates large tool/image buffers
    // in both passes. Paged/incremental callers supply real record coordinates
    // through normalizeCodexTranscriptRecordSource and never use this adapter.
    yield { line, startByte: 0, endByte: 0, recordOrdinal };
    recordOrdinal += 1;
  }
}

function normalizeCodexTranscriptPass(
  records: Iterable<ParsedRecordItem>,
  hooks: CodexParserHooks,
  canonicalReasoningCounts: Map<string, number>,
  provenance?: ParserProvenanceCollector,
): CodexParsedTranscript {
  const observedNow = hooks.now?.();
  let cwd: string | null = null;
  let sessionId: string | null = null;
  let derivedTitle: string | null = null;
  let model: string | null = null;
  const activeTurnIds = new Set<string>();
  let legacyTurnActive = false;
  let latestStartedTurnId: string | null | undefined;
  let lastAssistantIndex = -1;
  let previousTokenCountSignature: string | null = null;
  let contextUsage: CodexParserContextUsage | null = null;
  let messages: CodexParserMessage[] = [];
  const seenFast = new Map<string, number[]>();
  const reasoningTurnCursor = createReasoningTurnCursor();
  for (const item of records) {
    const entry = item.entry;
    if (!entry) continue;
    const record = item.record;

    const reasoningTurnKey = reasoningTurnKeyForEntry(entry, reasoningTurnCursor);
    const payload = isRecord(entry.payload) ? entry.payload : entry;
    const type = String(payload.type || entry.type || '');
    cwd = cwd || stringValue(payload.cwd) || stringValue(entry.cwd);
    model = payload.cortex_model_unknown === true ? null : normalizeModel(modelFromPayload(payload)) || model;
    sessionId =
      sessionId ||
      stringValue(payload.session_id) ||
      stringValue(payload.sessionId) ||
      sessionIdFromEvent(entry) ||
      stringValue(entry.session_id) ||
      stringValue(entry.sessionId);

    const hookContext = { entry, sessionId, cwd, now: observedNow } satisfies CodexParserHookContext;

    if (entry.type === 'event_msg') {
      const turnId = stringValue(payload.turn_id) || stringValue(payload.turnId);
      if (type === 'task_started') {
        if (turnId) {
          activeTurnIds.add(turnId);
          latestStartedTurnId = turnId;
        } else {
          legacyTurnActive = true;
          latestStartedTurnId = null;
        }
      } else if (type === 'task_complete' || type === 'turn_aborted') {
        if (!turnId || latestStartedTurnId === turnId) {
          activeTurnIds.clear();
          legacyTurnActive = false;
          latestStartedTurnId = undefined;
        } else {
          activeTurnIds.delete(turnId);
        }
        if (type === 'turn_aborted') {
          messages.push({
            role: 'assistant',
            text: '',
            model: model || undefined,
            phase: 'turn_interrupted',
            timestamp: entry.timestamp || payload.timestamp,
          });
          provenance?.append(messages.length - 1, entry, record);
        }
      }
    }

    const reasoning = reasoningSummariesFromEvent(entry);
    if (reasoning.length) {
      for (const summary of reasoning) {
        if (summary.source === 'summary') {
          const countKey = reasoningCountKey(reasoningTurnKey, summary.text);
          const matchingEventCount = canonicalReasoningCounts.get(countKey) || 0;
          if (matchingEventCount > 0) {
            canonicalReasoningCounts.set(countKey, matchingEventCount - 1);
            continue;
          }
        }
        messages.push({
          role: 'assistant',
          text: '',
          model: model || undefined,
          thinking: summary.text,
          phase: 'commentary',
          timestamp: entry.timestamp || payload.timestamp,
        });
        lastAssistantIndex = messages.length - 1;
        provenance?.append(lastAssistantIndex, entry, record);
      }
      continue;
    }

    if (entry.type === 'event_msg' && type === 'token_count') {
      const providerContextUsage = codexContextUsage(payload.info);
      if (providerContextUsage) contextUsage = providerContextUsage;
      const usage = payload.info?.last_token_usage;
      const signature = tokenCountSignature(usage, payload.info?.total_token_usage);
      if (usage && typeof usage === 'object' && signature !== previousTokenCountSignature && lastAssistantIndex >= 0) {
        previousTokenCountSignature = signature;
        const observedModel = model || normalizeModel(modelFromPayload(payload)) || undefined;
        const usageModel = observedModel || 'unknown-codex-model';
        const resolved = hooks.usageResolver === undefined
          ? fallbackUsage(usage, usageModel)
          : hooks.usageResolver(usage, usageModel, hookContext);
        if (resolved) {
          messages[lastAssistantIndex] = {
            ...messages[lastAssistantIndex],
            model: messages[lastAssistantIndex].model || observedModel,
            usage: resolved,
          };
          provenance?.update(lastAssistantIndex, entry, record);
        }
      } else {
        previousTokenCountSignature = signature;
      }
      continue;
    }

    if (isMcpToolCallEnd(entry)) {
      const intent = hooks.mcpUiResourceIntent?.(entry, {
        messages,
        sessionId,
        cwd,
        now: observedNow,
      });
      const hostFact = mcpUiHostFact(entry);
      const updated = attachMcpIntent(messages, intent?.ui);
      if (updated !== null && (intent?.ui !== undefined || hostFact)) {
        provenance?.update(updated, entry, record, hostFact || undefined);
      }
      continue;
    }

    for (const [position, hostFact] of mcpUiFactsFromToolOutput(entry).entries()) {
      const updated = attachMcpIntent(messages, hooks.mcpUiHostFactIntent?.(hostFact)?.ui, position);
      if (updated !== null) provenance?.update(updated, entry, record, hostFact);
    }

    const msg = messageFromEvent(entry, model || undefined, hooks, hookContext);
    if (!msg) continue;
    const fast = dedupeFastKey(msg);
    const bucket = seenFast.get(fast);
    if (bucket !== undefined) {
      const full = messageDedupeKey(msg);
      let duplicate = false;
      for (const index of bucket) {
        if (messageDedupeKey(messages[index]) === full) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) continue;
      bucket.push(messages.length);
    } else {
      seenFast.set(fast, [messages.length]);
    }
    if (msg.role === 'user' && !derivedTitle && msg.text) {
      derivedTitle = hooks.titleResolver === undefined
        ? defaultTitleFromUserText(msg.text, 60)
        : hooks.titleResolver(msg.text, 60, hookContext) ?? null;
    }
    messages.push(msg);
    provenance?.append(messages.length - 1, entry, record);
    if (msg.role === 'assistant') lastAssistantIndex = messages.length - 1;
  }

  const effectiveCwd = cwd || resolveDefaultCwd(hooks);
  const project = effectiveCwd && hooks.projectResolver
    ? hooks.projectResolver(effectiveCwd, { cwd: effectiveCwd, sessionId, now: observedNow }) || null
    : null;

  if (hooks.changeSummaryPolicy) {
    const changed = hooks.changeSummaryPolicy(messages, {
      sessionId,
      cwd,
      effectiveCwd,
      now: observedNow,
    });
    if (changed) messages = [...changed];
  }

  return {
    sessionId,
    cwd,
    derivedTitle,
    messages,
    contextUsage,
    activeTurn: legacyTurnActive || activeTurnIds.size > 0,
    openTurnIds: [...activeTurnIds],
    project,
  };
}

function parseRecord(line: string): RecordLike | null {
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is RecordLike {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function normalizeModel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return undefined;
  if (normalized === '<synthetic>' || /^unknown(?:-[a-z0-9]+)*-model$/i.test(normalized)) return undefined;
  return normalized.length <= 512 ? normalized : `${normalized.slice(0, 511)}…`;
}

function modelFromPayload(payload: RecordLike): string | null {
  return (
    stringValue(payload.model) ||
    stringValue(payload.model_id) ||
    stringValue(payload.modelId) ||
    stringValue(payload.model_slug) ||
    null
  );
}

function sessionIdFromEvent(entry: RecordLike): string | null {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const type = String(entry.type || payload.type || '');
  if (type === 'session_meta' || type === 'thread.started') return stringValue(payload.id);
  return null;
}

function resolveDefaultCwd(hooks: CodexParserHooks): string | null {
  if (typeof hooks.defaultCwd === 'function') return hooks.defaultCwd() || null;
  return hooks.defaultCwd || null;
}

function codexContextUsage(info: unknown): CodexParserContextUsage | null {
  if (!isRecord(info)) return null;
  const last = isRecord(info.last_token_usage) ? info.last_token_usage : null;
  const usedTokens = positiveNumber(last?.total_tokens)
    || positiveNumber(last?.input_tokens) + positiveNumber(last?.output_tokens);
  const limitTokens = positiveNumber(info.model_context_window);
  if (usedTokens <= 0 && limitTokens <= 0) return null;
  return { usedTokens, limitTokens };
}

function positiveNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function tokenCountSignature(lastUsage: unknown, totalUsage: unknown): string {
  return JSON.stringify({
    last: canonicalTokenUsage(lastUsage),
    total: isRecord(totalUsage) ? canonicalTokenUsage(totalUsage) : null,
  });
}

function canonicalTokenUsage(usage: unknown): Record<string, number> {
  const value = isRecord(usage) ? usage : {};
  return {
    input_tokens: positiveNumber(value.input_tokens),
    cached_input_tokens: positiveNumber(value.cached_input_tokens),
    output_tokens: positiveNumber(value.output_tokens),
    reasoning_output_tokens: positiveNumber(value.reasoning_output_tokens),
    total_tokens: positiveNumber(value.total_tokens),
  };
}

function fallbackUsage(usage: unknown, model: string): CodexParserUsage | null {
  if (!isRecord(usage)) return null;
  const inputTokens = positiveNumber(usage.input_tokens);
  const outputTokens = positiveNumber(usage.output_tokens);
  const totalTokens = positiveNumber(usage.total_tokens);
  const cacheRead = Math.min(inputTokens, positiveNumber(usage.cached_input_tokens));
  if (inputTokens + outputTokens === 0 && totalTokens > 0) return null;
  const tokens: CodexParserUsageTokens = {
    input: inputTokens - cacheRead,
    output: outputTokens,
    cacheRead,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    cacheWrite: 0,
    total: inputTokens - cacheRead + outputTokens + cacheRead,
  };
  return {
    model,
    tokens,
    costUsd: null,
    unpricedTokens: tokens.total,
  };
}

function reasoningSummariesFromEvent(entry: RecordLike): ReasoningSummary[] {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const type = String(payload.type || entry.type || '');
  if (entry.type === 'event_msg' && type === 'agent_reasoning') {
    const text = stringValue(payload.text)?.trim();
    return text ? [{ text, source: 'event' }] : [];
  }
  if (entry.type !== 'response_item' || type !== 'reasoning' || !Array.isArray(payload.summary)) return [];
  return payload.summary
    .map((item: unknown) => isRecord(item) ? stringValue(item.text)?.trim() || '' : '')
    .filter(Boolean)
    .map((text: string) => ({ text, source: 'summary' as const }));
}

function createReasoningTurnCursor(): ReasoningTurnCursor {
  return { currentKey: 'rollout', legacyOrdinal: 0 };
}

function reasoningTurnKeyForEntry(entry: RecordLike, cursor: ReasoningTurnCursor): string {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const item = isRecord(payload.item) ? payload.item : null;
  const type = String(payload.type || entry.type || '');
  const role = payload.role || item?.role || entry.role;
  const explicitTurnId = reasoningTurnId(entry);
  const startsProviderTurn = entry.type === 'event_msg' && type === 'task_started';
  const startsLegacyUserTurn = entry.type === 'response_item' && (role === 'user' || type === 'user_message');

  if (startsProviderTurn || startsLegacyUserTurn) {
    if (explicitTurnId) cursor.currentKey = `turn:${explicitTurnId}`;
    else {
      cursor.legacyOrdinal += 1;
      cursor.currentKey = `legacy:${cursor.legacyOrdinal}`;
    }
  } else if (cursor.currentKey === 'rollout' && explicitTurnId) {
    cursor.currentKey = `turn:${explicitTurnId}`;
  }

  return explicitTurnId ? `turn:${explicitTurnId}` : cursor.currentKey;
}

function reasoningTurnId(entry: RecordLike): string | null {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const item = isRecord(payload.item) ? payload.item : null;
  const metadata =
    (isRecord(payload.internal_chat_message_metadata_passthrough)
      ? payload.internal_chat_message_metadata_passthrough
      : null) ||
    (isRecord(item?.internal_chat_message_metadata_passthrough)
      ? item.internal_chat_message_metadata_passthrough
      : null);
  return (
    stringValue(payload.turn_id) ||
    stringValue(payload.turnId) ||
    stringValue(item?.turn_id) ||
    stringValue(item?.turnId) ||
    stringValue(metadata?.turn_id) ||
    stringValue(metadata?.turnId)
  );
}

function reasoningCountKey(turnKey: string, text: string): string {
  return JSON.stringify([turnKey, text]);
}

function collectAgentReasoningCountsByTurn(records: Iterable<ParsedRecordItem>): Map<string, number> {
  const counts = new Map<string, number>();
  const cursor = createReasoningTurnCursor();
  for (const item of records) {
    const entry = item.entry;
    if (!entry) continue;
    const turnKey = reasoningTurnKeyForEntry(entry, cursor);
    for (const summary of reasoningSummariesFromEvent(entry)) {
      if (summary.source !== 'event') continue;
      const countKey = reasoningCountKey(turnKey, summary.text);
      counts.set(countKey, (counts.get(countKey) || 0) + 1);
    }
  }
  return counts;
}

function messageFromEvent(
  entry: RecordLike,
  currentModel: string | undefined,
  hooks: CodexParserHooks,
  hookContext: CodexParserHookContext,
): CodexParserMessage | null {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const type = String(payload.type || entry.type || '');
  if (entry.type === 'event_msg' && (type === 'agent_message' || type === 'user_message')) return null;

  if (type === 'function_call' && payload.name === CODEX_ASYNC_QUESTION_TOOL) {
    const asyncQuestion = codexAsyncQuestionFromArguments(payload.arguments);
    if (asyncQuestion?.kind === 'question') {
      return { role: 'assistant', text: '', timestamp: entry.timestamp || payload.timestamp,
        toolUses: [{ name: 'AskUserQuestion', input: asyncQuestion.input }] };
    }
    if (asyncQuestion) return { role: 'assistant', text: asyncQuestion.text, timestamp: entry.timestamp || payload.timestamp };
  }
  if (type === 'function_call' && payload.namespace === 'collaboration') {
    let args: Record<string, unknown> = {};
    try { args = typeof payload.arguments === 'string' ? JSON.parse(payload.arguments) : isRecord(payload.arguments) ? payload.arguments : {}; } catch { /* Unknown provider shape. */ }
    const tool = String(payload.name || 'collaboration');
    const target = String(args.target || args.task_name || 'sub-agent');
    const kind = tool === 'spawn_agent' ? 'spawned' : tool === 'wait_agent' ? 'waiting' : tool === 'close_agent' ? 'completed' : tool === 'send_message' || tool === 'followup_task' ? 'message_sent' : 'message_received';
    const label = kind === 'spawned' ? `Starting ${target}` : kind === 'waiting' ? 'Waiting for sub-agents…' : kind === 'completed' ? `Closing ${target}` : kind === 'message_sent' ? `Message sent to ${target} · Codex encrypted this message` : `Collaboration: ${tool}`;
    return { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: { kind, agentId: kind === 'waiting' ? '' : target, text: label, ...(kind === 'message_sent' ? { encrypted: true } : {}) },
    };
  }

  const activity = isRecord(payload.item) ? payload.item : null;
  if (activity?.type === 'SubAgentActivity' && typeof activity.agent_thread_id === 'string') {
    const name = typeof activity.agent_path === 'string' ? activity.agent_path : activity.agent_thread_id;
    const kind = activity.kind === 'completed' ? 'completed' : activity.kind === 'failed' ? 'failed' : activity.kind === 'interacted' ? 'message_received' : 'spawned';
    return { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: { kind, agentId: activity.agent_thread_id, text: `${name} · ${kind === 'spawned' ? 'started' : kind === 'message_received' ? 'active' : kind}` },
    };
  }

  if (type === 'agent_message' && typeof payload.author === 'string' && typeof payload.recipient === 'string') {
    const content = Array.isArray(payload.content) ? payload.content.map(extractText).join('') : extractText(payload);
    const envelope = /Message Type:\s*(\w+)[\s\S]*?Payload:\s*([\s\S]*)/i.exec(content);
    const encrypted = envelope?.[1] !== 'FINAL_ANSWER';
    const result = !encrypted ? envelope?.[2]?.trim() || '' : '';
    return {
      role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: {
        kind: envelope?.[1] === 'NEW_TASK' ? 'new_task' : envelope?.[1] === 'FINAL_ANSWER' ? 'completed' : 'message_received', agentId: payload.author,
        text: encrypted ? `${payload.author} → ${payload.recipient} · Codex encrypted this message` : `${payload.author} → ${payload.recipient} · ${result || 'Message received'}`,
        ...(encrypted ? { encrypted: true } : {}),
        ...(result ? { result } : {}),
      },
    };
  }

  const role = payload.role || (isRecord(payload.item) ? payload.item.role : undefined) || entry.role || (isRecord(entry.item) ? entry.item.role : undefined);
  const item = isRecord(payload.item)
    ? payload.item
    : isRecord(entry.item)
      ? entry.item
      : isRecord(payload.message)
        ? payload.message
        : isRecord(entry.message)
          ? entry.message
          : payload;
  const timestamp = entry.timestamp || payload.timestamp || item.timestamp;
  const phase = typeof item.phase === 'string'
    ? item.phase
    : typeof payload.phase === 'string'
      ? payload.phase
      : undefined;
  const messageModel = normalizeModel(modelFromPayload(item))
    || normalizeModel(modelFromPayload(payload))
    || normalizeModel(currentModel);

  if (role === 'user' || type === 'user_message') {
    const rawText = extractText(item) || extractText(payload);
    if (!rawText) return null;
    const transformed = hooks.userTextTransform
      ? hooks.userTextTransform(rawText, hookContext)
      : defaultUserTextTransform(rawText);
    if (!transformed) return null;
    const parsed = hooks.parseAttachments?.(transformed, hookContext) || { text: transformed };
    const images = mergeImages(parsed.images, extractImages(item, hooks, hookContext), extractImages(payload, hooks, hookContext));
    const files = parsed.files?.length ? parsed.files.map((file) => ({ ...file })) : undefined;
    if (!parsed.text && !images?.length && !files) return null;
    return { role: 'user', text: parsed.text, images, ...(files ? { files } : {}), timestamp };
  }

  if (role === 'assistant' || type === 'agent_message' || type === 'assistant_message') {
    const rawText = extractText(item) || extractText(payload);
    const text = hooks.assistantTextTransform?.(rawText, hookContext) ?? rawText;
    // Preserve the legacy reader's presentation semantics, including its
    // duplicate extraction when item and payload are the same object.
    const toolUses = extractToolUses(item).concat(extractToolUses(payload));
    const images = mergeImages(extractImages(item, hooks, hookContext), extractImages(payload, hooks, hookContext));
    if (!text && !toolUses.length && !images?.length) return null;
    return {
      role: 'assistant',
      text,
      model: messageModel,
      images,
      toolUses: toolUses.length ? toolUses : undefined,
      phase,
      timestamp,
    };
  }

  const images = mergeImages(extractImages(item, hooks, hookContext), extractImages(payload, hooks, hookContext));
  if (images?.length) {
    const rawText = extractText(item) || extractText(payload);
    return {
      role: 'assistant',
      text: hooks.assistantTextTransform?.(rawText, hookContext) ?? rawText,
      model: messageModel,
      images,
      phase,
      timestamp,
    };
  }

  const toolUses = extractToolUses(item);
  if (toolUses.length) return { role: 'assistant', text: '', model: messageModel, toolUses, timestamp };
  return null;
}

function extractText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return '';
  if (typeof value.text === 'string') return value.text;
  if (typeof value.message === 'string') return value.message;
  if (typeof value.content === 'string') return value.content;
  if (Array.isArray(value.content)) return value.content.map(extractText).filter(Boolean).join('');
  if (Array.isArray(value.parts)) return value.parts.map(extractText).filter(Boolean).join('');
  return '';
}

function extractImages(value: unknown, hooks: CodexParserHooks, context: CodexParserHookContext): CodexParserImage[] {
  if (!isRecord(value)) return [];
  const out: CodexParserImage[] = [];
  collectImages(value, out, hooks, context);
  return out;
}

function collectImages(
  value: RecordLike,
  out: CodexParserImage[],
  hooks: CodexParserHooks,
  context: CodexParserHookContext,
): void {
  const type = String(value.type || '');
  if (type === 'imageGeneration' || (type === 'Extension' && value.kind === 'image_gen.generation')) {
    const generated = generatedImage(value, hooks, context);
    if (generated) out.push(generated);
    return;
  }
  const isImageBlock = type === 'input_image' || type === 'output_image' || type === 'image';
  const isGeneratedImage = type === 'image_generation_call' || type === 'image_generation_end';
  const source = isRecord(value.source) ? value.source : null;
  const imageUrl = imageUrlValue(value.image_url)
    || imageUrlValue(value.url)
    || imageUrlValue(value.dataUrl)
    || imageUrlValue(value.data_url);
  const data = stringValue(value.data)
    || stringValue(value.b64_json)
    || stringValue(source?.data)
    || (isGeneratedImage ? stringValue(value.result) : null);
  const filePath = stringValue(value.path) || stringValue(value.file_path) || stringValue(value.filePath);
  const mime = stringValue(value.mime_type)
    || stringValue(value.media_type)
    || stringValue(value.mimeType)
    || stringValue(source?.media_type)
    || stringValue(source?.mimeType)
    || 'image/png';

  if (isImageBlock && imageUrl) {
    out.push({ name: imageName(value), url: resolveImageUrl(imageUrl, hooks, context) });
  } else if ((isImageBlock || isGeneratedImage) && data) {
    out.push({
      name: imageName(value),
      url: data.startsWith('data:') ? data : `data:${mime};base64,${data}`,
      ...(isGeneratedImage ? { generated: true } : {}),
    });
  } else if (isLikelyImagePath(filePath)) {
    out.push({ name: baseName(filePath), url: resolveImageUrl(proxyLocalImageUrl(filePath), hooks, context) });
  }

  for (const key of ['content', 'items', 'calls', 'output', 'result', 'results', 'source']) {
    const child = value[key];
    if (Array.isArray(child)) {
      for (const item of child) if (isRecord(item)) collectImages(item, out, hooks, context);
    } else if (isRecord(child)) {
      collectImages(child, out, hooks, context);
    }
  }
}

/**
 * A completed Codex image generation item (`imageGeneration` from the app
 * server, `Extension`/`image_gen.generation` in rollout files). Like Codex,
 * prefer the saved file and fall back to the inline base64 result.
 */
function generatedImage(
  value: RecordLike,
  hooks: CodexParserHooks,
  context: CodexParserHookContext,
): CodexParserImage | null {
  if (value.status === 'failed' || value.failure) return null;
  const savedPath = stringValue(value.savedPath) || stringValue(value.saved_path);
  if (savedPath) {
    return { name: baseName(savedPath), url: resolveImageUrl(proxyLocalImageUrl(savedPath), hooks, context), generated: true };
  }
  const result = stringValue(value.result);
  if (!result) return null;
  return {
    name: 'Generated image',
    url: result.startsWith('data:') ? result : `data:image/png;base64,${result}`,
    generated: true,
  };
}

function imageUrlValue(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  return isRecord(value) ? stringValue(value.url) : null;
}

function imageName(value: RecordLike): string {
  return stringValue(value.name) || stringValue(value.file_name) || stringValue(value.filename) || 'Image';
}

function isLikelyImagePath(value: string | null): value is string {
  return !!value && /\.(png|jpe?g|gif|webp|bmp|svg|heic)(?:[?#]|$)/i.test(value);
}

function baseName(value: string): string {
  const clean = value.split(/[\\/]/).pop() || value;
  return clean || 'Image';
}

function proxyLocalImageUrl(value: string): string {
  if (/^(?:https?:|data:|\/api\/)/i.test(value)) return value;
  let filePath = value;
  if (filePath.startsWith('file://')) filePath = decodeURIComponent(filePath.slice('file://'.length));
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(filePath)) return `/api/local-file?path=${encodeURIComponent(filePath)}`;
  return value;
}

function resolveImageUrl(value: string, hooks: CodexParserHooks, context: CodexParserHookContext): string {
  return hooks.imageUrlResolver?.(value, context) || value;
}

function mergeImages(...groups: Array<readonly CodexParserImage[] | undefined>): CodexParserImage[] | undefined {
  const images = groups.flatMap((group) => group || []);
  if (!images.length) return undefined;
  const seen = new Set<string>();
  return images.filter((image) => {
    if (seen.has(image.url)) return false;
    seen.add(image.url);
    return true;
  });
}

function messageDedupeKey(message: CodexParserMessage): string {
  if (message.subagentEvent) return `${message.role}:${message.timestamp || ''}:${JSON.stringify(message.subagentEvent)}`;
  const images = JSON.stringify(message.images || []);
  if (message.images?.length && !message.text && !message.toolUses?.length) {
    return `${message.role}:images:${images}`;
  }
  return `${message.role}:${message.timestamp || ''}:${message.text}:${JSON.stringify(message.toolUses || [])}:${images}`;
}

/**
 * Cheap pre-filter for the dedupe set. Equal full keys always share a fast
 * key (it derives from the same fields), so a fast miss skips the expensive
 * `JSON.stringify` of tool inputs and image data URLs entirely; a fast hit
 * falls back to the full-key comparison, keeping dedupe decisions identical.
 */
function dedupeFastKey(message: CodexParserMessage): string {
  if (message.subagentEvent) {
    return `sub:${message.role}:${message.timestamp || ''}:${compactDedupeHash(JSON.stringify(message.subagentEvent))}`;
  }
  const text = typeof message.text === 'string' ? message.text : `${message.text}`;
  const tools = message.toolUses?.map((tool) => tool.name).join(',') ?? '';
  const images = message.images?.map((image) => `${image.name}:${image.url.length}`).join(',') ?? '';
  // Mirror the full-key branches exactly: the images-only branch ignores the
  // timestamp, so the fast key must too — otherwise equal full keys would
  // land in different buckets and duplicates would be missed.
  if (message.images?.length && !message.text && !message.toolUses?.length) {
    return `img:${message.role}:${images}`;
  }
  return `${message.role}:${message.timestamp || ''}:${text.length}:${compactDedupeHash(text)}:${tools}:${images}`;
}

function defaultUserTextTransform(text: string): string | null {
  const withoutWhatsapp = text.replace(WHATSAPP_PROMPT_PREFIX, '');
  if (isCodexInjectedContextMessage(withoutWhatsapp)) return null;
  return withoutWhatsapp;
}

function isCodexInjectedContextMessage(text: string): boolean {
  let rest = text.trim();
  if (!CODEX_CONTEXT_BLOCK.test(rest)) return false;
  while (CODEX_CONTEXT_BLOCK.test(rest)) rest = rest.replace(CODEX_CONTEXT_BLOCK, '');
  return rest.trim() === '';
}

function defaultTitleFromUserText(text: string, max: number): string {
  const trimmed = text.trimStart();
  if (CODEX_ATTACHMENT_PREAMBLE.test(trimmed)) {
    const heading = CODEX_REQUEST_HEADING.exec(trimmed);
    if (heading) return firstLine(trimmed.slice(heading.index + heading[0].length).trim(), max);
  }
  return firstLine(text, max);
}

function firstLine(text: string, max: number): string {
  const line = text.split('\n').find(Boolean) || text;
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

function extractToolUses(value: unknown): CodexParserToolUse[] {
  if (!isRecord(value)) return [];
  const out: CodexParserToolUse[] = [];
  const type = String(value.type || '');
  if (isCodexToolCallType(type)) {
    if (value.namespace === 'collaboration') return out;
    const name = value.name || value.tool_name || (isRecord(value.function) ? value.function.name : undefined) || toolNameFromCodexType(type);
    let input = value.input ?? value.arguments ?? (isRecord(value.function) ? value.function.arguments : undefined) ?? value.params ?? {};
    if (value.namespace === 'collaboration' && typeof input === 'string') {
      try { input = JSON.parse(input); } catch { /* Keep malformed provider input opaque. */ }
    }
    if (value.namespace === 'collaboration' && isRecord(input) && typeof input.message === 'string' && /^gAAAA/.test(input.message)) {
      input = { ...input, message: '[encrypted by Codex]' };
    }
    out.push({ name: String(name), input });
  }
  for (const key of ['content', 'items', 'calls']) {
    const child = value[key];
    if (Array.isArray(child)) for (const item of child) out.push(...extractToolUses(item));
  }
  return out;
}

function isCodexToolCallType(type: string): boolean {
  return type === 'function_call' || type === 'custom_tool_call' || type === 'tool_search_call' || type === 'tool_call';
}

function toolNameFromCodexType(type: string): string {
  return type === 'tool_search_call' ? 'tool_search' : type || 'tool';
}

function isMcpToolCallEnd(entry: RecordLike): boolean {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  return entry.type === 'event_msg' && String(payload.type || entry.type || '') === 'mcp_tool_call_end';
}

function attachMcpIntent(messages: CodexParserMessage[], ui: unknown, rowsBack = 0): number | null {
  let remaining = rowsBack;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const toolUses = messages[index].toolUses;
    if (!toolUses?.length) continue;
    if (remaining > 0) {
      remaining -= 1;
      continue;
    }
    const last = toolUses[toolUses.length - 1];
    if (ui !== undefined && last.ui === undefined) last.ui = ui;
    return index;
  }
  return null;
}

function mcpUiHostFact(entry: RecordLike): CodexParserMcpUiHostFact | null {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const result = isRecord(payload.result) ? payload.result : null;
  const ok = isRecord(result?.Ok) ? result.Ok : null;
  const content = ok?.content;
  if (typeof content !== 'string' && !Array.isArray(content)) return null;
  let serialized: string;
  try {
    serialized = JSON.stringify(content);
  } catch {
    return null;
  }
  if (new TextEncoder().encode(serialized).byteLength > 512 * 1024) return null;
  return { type: 'mcp_ui', content };
}

const PRINTED_MCP_RESOURCE = '"resource":{"uri":"ui://';
const CODEX_TRUNCATION_NOTICE = /…\d+ tokens truncated…/;

/**
 * Pages printed by the code-mode harness. Current Codex rollouts write no
 * `mcp_tool_call_end`: an MCP call runs inside an `exec` script, so its result
 * reaches the transcript only as whatever that script printed. The printed text
 * can be cut anywhere, so a resource whose HTML did not survive whole yields a
 * uri-only fact for the host to resolve from the page it cached while live.
 */
function mcpUiFactsFromToolOutput(entry: RecordLike): CodexParserMcpUiHostFact[] {
  if (entry.type !== 'response_item' || !isRecord(entry.payload)) return [];
  const { type, output } = entry.payload;
  if (type !== 'function_call_output' && type !== 'custom_tool_call_output') return [];
  const text = typeof output === 'string'
    ? output
    : Array.isArray(output)
      ? output.map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : '')).join('')
      : '';
  const facts: CodexParserMcpUiHostFact[] = [];
  const seenUris = new Set<string>();
  let from = text.indexOf(PRINTED_MCP_RESOURCE);
  while (from >= 0) {
    const start = from + '"resource":'.length;
    const end = jsonObjectEnd(text, start);
    const resource = end === -1 ? null : parseJsonRecord(text.slice(start, end));
    const uri = typeof resource?.uri === 'string' ? resource.uri : /^\{"uri":"(ui:\/\/[^"\\]+)"/.exec(text.slice(start, start + 2048))?.[1];
    if (uri && !seenUris.has(uri)) {
      seenUris.add(uri);
      const whole = typeof resource?.text === 'string' && !CODEX_TRUNCATION_NOTICE.test(resource.text);
      const fact = mcpUiFactWithinLimit(whole
        ? [{ type: 'resource', resource: { uri, mimeType: resource.mimeType, text: resource.text } }]
        : [{ type: 'mcp_ui_cached', uri }]);
      if (fact) facts.push(fact);
    }
    if (end === -1) break;
    from = text.indexOf(PRINTED_MCP_RESOURCE, end);
  }
  // A script that prints the whole MCP result shows a host pointer only inside
  // the escaped text block, and truncation often removes the raw resource
  // block after it. The escaped form names a uri only, so it resolves through
  // the page cached live and never through the printed text.
  for (const match of text.matchAll(ESCAPED_PRINTED_MCP_POINTER)) {
    const uri = match[1];
    if (seenUris.has(uri)) continue;
    seenUris.add(uri);
    const fact = mcpUiFactWithinLimit([{ type: 'mcp_ui_cached', uri }]);
    if (fact) facts.push(fact);
  }
  return facts;
}

const ESCAPED_PRINTED_MCP_POINTER = /\\"resource\\":\{\\"uri\\":\\"(ui:\/\/[\w.-]+(?:\/[\w./-]*)?)\\"/g;

/** Index just past the JSON object opening at `start`, or -1 if it never closes. */
function jsonObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

function parseJsonRecord(text: string): RecordLike | null {
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function mcpUiFactWithinLimit(content: readonly unknown[]): CodexParserMcpUiHostFact | null {
  return new TextEncoder().encode(JSON.stringify(content)).byteLength > 512 * 1024
    ? null
    : { type: 'mcp_ui', content };
}

function provenanceFor(
  entry: RecordLike,
  record: CodexLineRecord,
  emissionOrdinals: Map<number, number>,
): CodexParserMessageProvenance {
  const payload = isRecord(entry.payload) ? entry.payload : entry;
  const item = isRecord(payload.item) ? payload.item : null;
  const turnIdentity = reasoningTurnId(entry);
  const explicitEvent = stringValue(payload.id)
    || stringValue(payload.event_id)
    || stringValue(payload.eventId)
    || stringValue(item?.id)
    || stringValue(entry.id)
    || turnIdentity;
  const type = String(payload.type || entry.type || 'unknown');
  const emissionOrdinal = emissionOrdinals.get(record.recordOrdinal) || 0;
  emissionOrdinals.set(record.recordOrdinal, emissionOrdinal + 1);
  return {
    startByte: record.startByte,
    endByte: record.endByte,
    recordOrdinal: record.recordOrdinal,
    eventIdentity: explicitEvent || `${type}:${record.recordOrdinal}`,
    turnIdentity,
    emissionOrdinal,
  };
}
