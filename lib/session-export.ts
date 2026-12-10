import { replyDisplayText } from './selection-reply-format';
import { stripBrowserMemory } from './browser-memory';
import {
  isAutoInjectedUserText,
  stripInjectedRequestWrapper,
  stripRealtimeDelegationWrapper,
} from './injected-messages';
import type { EngineKind } from './engines/types';
import type { ChatMessage, Conversation, SubagentRef, ToolUse } from './types';

export const SESSION_TRANSCRIPT_EXPORT_FORMAT = 'cortex.session-transcript' as const;
export const SESSION_TRANSCRIPT_EXPORT_VERSION = 1 as const;

const MAX_EXPORT_STRING_CHARS = 12_000;
const MAX_EXPORT_ARRAY_ITEMS = 200;
const MAX_EXPORT_OBJECT_KEYS = 200;
const MAX_EXPORT_DEPTH = 8;
const SECRET_KEY_RE = /(^|[_-])(authorization|cookie|password|secret|access[_-]?token|refresh[_-]?token|api[_-]?key|session[_-]?token)($|[_-])/i;
const SENSITIVE_QUERY_RE = /^(token|access_token|signature|sig|key|policy|credential|x-amz-signature|x-goog-signature|se|sp|sv)$/i;

export type SessionTranscriptEventType =
  | 'user_instruction'
  | 'assistant_update'
  | 'tool_call'
  | 'image_result'
  | 'change_summary'
  | 'final_answer';

export interface SessionTranscriptEvent {
  sequence: number;
  type: SessionTranscriptEventType;
  timestamp: string | null;
  text?: string;
  phase?: string;
  model?: string;
  tool?: { name: string; input: unknown };
  images?: Array<{ name: string; reference: string }>;
  changes?: {
    branch: string;
    files: Array<{ path: string; oldPath?: string; status: string; additions: number; deletions: number; binary?: boolean }>;
  };
}

export interface SessionTranscriptTurn {
  index: number;
  events: SessionTranscriptEvent[];
}

export interface SessionTranscriptExport {
  format: typeof SESSION_TRANSCRIPT_EXPORT_FORMAT;
  version: typeof SESSION_TRANSCRIPT_EXPORT_VERSION;
  exportedAt: string;
  provider: EngineKind;
  projectSlug: string;
  sessionId: string;
  title: string | null;
  scope: { kind: 'session' } | { kind: 'turn'; turnIndex: number };
  snapshot: { activeTurn: boolean; revision: string | null; sourceMessageCount: number };
  turns: SessionTranscriptTurn[];
  subagents?: SubagentRef[];
  warnings: string[];
}

export interface BuildSessionTranscriptExportInput {
  conversation: Conversation;
  provider: EngineKind;
  projectSlug: string;
  sessionId: string;
  turnIndex?: number;
  turnTimestamp?: string;
  exportedAt?: string;
}

export function buildSessionTranscriptExport(input: BuildSessionTranscriptExportInput): SessionTranscriptExport {
  const warnings = new Set<string>();
  const turns = conversationTurns(
    input.conversation.messages,
    warnings,
    input.conversation.activeTurn === true,
  );
  let selectedTurns = turns;
  let scope: SessionTranscriptExport['scope'] = { kind: 'session' };
  const requestedTimestamp = input.turnTimestamp ? normalizedTimestamp(input.turnTimestamp) : null;
  const selectedTurnIndex = requestedTimestamp
    ? turns.findIndex((turn) => turn.events[0]?.timestamp === requestedTimestamp)
    : input.turnIndex;
  if (selectedTurnIndex !== undefined) {
    if (!Number.isSafeInteger(selectedTurnIndex) || selectedTurnIndex < 0 || selectedTurnIndex >= turns.length) {
      throw new RangeError('The selected transcript turn was not found.');
    }
    selectedTurns = [turns[selectedTurnIndex]];
    scope = { kind: 'turn', turnIndex: selectedTurnIndex };
  }

  if (input.conversation.activeTurn) {
    warnings.add('This export is a snapshot of an active turn and may not include later events.');
  }
  warnings.add('Provider-private reasoning is omitted. Visible commentary, tool calls, changes, and final answers are retained.');
  warnings.add('Some providers do not expose tool return payloads in the normalized transcript; visible outcomes and image results remain included.');

  return {
    format: SESSION_TRANSCRIPT_EXPORT_FORMAT,
    version: SESSION_TRANSCRIPT_EXPORT_VERSION,
    exportedAt: input.exportedAt || new Date().toISOString(),
    provider: input.provider,
    projectSlug: sanitizeExportText(input.projectSlug),
    sessionId: sanitizeExportText(input.sessionId),
    title: input.conversation.title ? sanitizeExportText(input.conversation.title) : null,
    scope,
    snapshot: {
      activeTurn: input.conversation.activeTurn === true,
      revision: input.conversation.revision ? sanitizeExportText(input.conversation.revision) : null,
      sourceMessageCount: input.conversation.messages.length,
    },
    turns: selectedTurns,
    ...(input.conversation.subagents?.length ? { subagents: input.conversation.subagents.map((agent) => ({
      ...agent,
      id: sanitizeExportText(agent.id), name: sanitizeExportText(agent.name), label: sanitizeExportText(agent.label),
      ...(agent.task ? { task: sanitizeExportText(stripInjectedRequestWrapper(stripBrowserMemory(agent.task))) } : {}),
      ...(agent.resultPreview ? { resultPreview: sanitizeExportText(agent.resultPreview) } : {}),
    })) } : {}),
    warnings: [...warnings],
  };
}

export function renderSessionTranscriptMarkdown(document: SessionTranscriptExport): string {
  const lines = [
    `# ${document.scope.kind === 'turn' ? `Cortex turn ${document.scope.turnIndex + 1}` : 'Cortex session transcript'}`,
    '',
    `- Provider: ${document.provider}`,
    `- Session: ${document.sessionId}`,
    `- Project: ${document.projectSlug}`,
    `- Title: ${document.title || 'Untitled'}`,
    `- Exported: ${document.exportedAt}`,
    `- Active snapshot: ${document.snapshot.activeTurn ? 'yes' : 'no'}`,
    `- Normalized source messages: ${document.snapshot.sourceMessageCount}`,
    '',
  ];

  for (const turn of document.turns) {
    lines.push(`## Turn ${turn.index + 1}`, '');
    for (const event of turn.events) {
      const meta = [event.timestamp, event.model ? `model: ${event.model}` : '', event.phase ? `phase: ${event.phase}` : '']
        .filter(Boolean)
        .join(' · ');
      if (event.type === 'user_instruction') {
        lines.push('### User instruction', '', event.text || '', '');
      } else if (event.type === 'assistant_update') {
        lines.push('### Assistant update', ...(meta ? ['', meta] : []), '', event.text || '', '');
      } else if (event.type === 'final_answer') {
        lines.push('### Final answer', ...(meta ? ['', meta] : []), '', event.text || '', '');
      } else if (event.type === 'tool_call' && event.tool) {
        lines.push(`### Action: ${event.tool.name}`, ...(meta ? ['', meta] : []), '', '```json', safeJson(event.tool.input), '```', '');
      } else if (event.type === 'image_result') {
        lines.push('### Image result', '');
        for (const image of event.images || []) lines.push(`- ${image.name}: ${image.reference}`);
        lines.push('');
      } else if (event.type === 'change_summary' && event.changes) {
        lines.push('### File changes', '', `Branch: ${event.changes.branch}`, '');
        for (const file of event.changes.files) {
          lines.push(`- ${file.status} ${file.oldPath ? `${file.oldPath} → ` : ''}${file.path} (+${file.additions}/-${file.deletions})${file.binary ? ' [binary]' : ''}`);
        }
        lines.push('');
      }
    }
  }

  if (document.subagents?.length) {
    lines.push('## Sub-agents', '');
    for (const agent of document.subagents) {
      lines.push(`### ${agent.label}`, '', `- Status: ${agent.status}`, `- ID: ${agent.id}`);
      if (agent.taskEncrypted) lines.push('- Task: encrypted by Codex');
      else if (agent.task) lines.push(`- Task: ${agent.task}`);
      if (agent.resultPreview) lines.push('', agent.resultPreview);
      lines.push('');
    }
  }

  if (document.warnings.length) {
    lines.push('## Export notes', '');
    for (const warning of document.warnings) lines.push(`- ${warning}`);
    lines.push('');
  }
  return `${lines.join('\n').trim()}\n`;
}

/** Source-neutral projection for the MCP reader; keeps the export's redaction/order. */
export function projectConversationTranscript(conversation: Conversation) {
  const warnings = new Set<string>();
  const messages = conversation.messages.map((message) => ({ ...message, text: stripInjectedRequestWrapper(stripRealtimeDelegationWrapper(stripBrowserMemory(message.text))) }));
  const turns = conversationTurns(messages, warnings, conversation.activeTurn === true);
  warnings.add('Private reasoning, hidden runtime wrappers and embedded media are omitted. Export field caps apply.');
  if (conversation.activeTurn) warnings.add('This is an active snapshot; later content may change the cursor.');
  return { title: sanitizeExportText(conversation.title || ''), activeTurn: conversation.activeTurn === true, turns, warnings: [...warnings] };
}

/** Apply the existing export's credential and size filters to host tool metadata. */
export function sanitizeConversationToolValue(value: unknown): unknown {
  const strip = (item: unknown): unknown => typeof item === 'string'
    ? stripInjectedRequestWrapper(stripRealtimeDelegationWrapper(stripBrowserMemory(item)))
    : Array.isArray(item) ? item.map(strip) : item && typeof item === 'object'
      ? Object.fromEntries(Object.entries(item).map(([key, child]) => [key, strip(child)])) : item;
  return strip(sanitizeExportValue(value));
}

function conversationTurns(
  messages: ChatMessage[],
  warnings: Set<string>,
  activeTurn: boolean,
): SessionTranscriptTurn[] {
  const turns: SessionTranscriptTurn[] = [];
  let current: SessionTranscriptTurn | null = null;
  let sequence = 0;

  for (const message of messages) {
    if (message.role === 'user') {
      const text = visibleUserText(message.text);
      if (!text || isAutoInjectedUserText(text)) continue;
      current = { index: turns.length, events: [] };
      turns.push(current);
      current.events.push({
        sequence: sequence += 1,
        type: 'user_instruction',
        timestamp: exportTimestamp(message.timestamp),
        text: sanitizeExportText(text),
      });
      addImageEvent(current, message, () => sequence += 1, warnings);
      continue;
    }

    if (!current) {
      warnings.add('Assistant events before the first visible user instruction were omitted.');
      continue;
    }
    if (message.subagentEvent) continue;
    if (message.text.trim()) {
      current.events.push({
        sequence: sequence += 1,
        type: message.phase === 'final_answer' ? 'final_answer' : 'assistant_update',
        timestamp: exportTimestamp(message.timestamp),
        text: sanitizeExportText(message.text),
        ...(message.phase ? { phase: sanitizeExportText(message.phase) } : {}),
        ...(message.model ? { model: sanitizeExportText(message.model) } : {}),
      });
    }
    for (const tool of message.toolUses || []) {
      current.events.push(toolCallEvent(tool, message, sequence += 1));
    }
    addImageEvent(current, message, () => sequence += 1, warnings);
    if (message.changeSummary) {
      current.events.push({
        sequence: sequence += 1,
        type: 'change_summary',
        timestamp: exportTimestamp(message.timestamp),
        changes: {
          branch: sanitizeExportText(message.changeSummary.branch),
          files: message.changeSummary.files.map((file) => ({
            path: sanitizeExportText(file.path),
            ...(file.oldPath ? { oldPath: sanitizeExportText(file.oldPath) } : {}),
            status: sanitizeExportText(file.status),
            additions: file.additions,
            deletions: file.deletions,
            ...(file.binary ? { binary: true } : {}),
          })),
        },
      });
    }
  }

  for (const turn of turns) {
    if (activeTurn && turn === turns.at(-1)) continue;
    if (turn.events.some((event) => event.type === 'final_answer')) continue;
    const lastAssistantText = [...turn.events].reverse().find((event) => event.type === 'assistant_update');
    if (lastAssistantText) lastAssistantText.type = 'final_answer';
  }
  return turns;
}

function toolCallEvent(tool: ToolUse, message: ChatMessage, sequence: number): SessionTranscriptEvent {
  return {
    sequence,
    type: 'tool_call',
    timestamp: exportTimestamp(message.timestamp),
    tool: {
      name: sanitizeExportText(tool.name),
      input: sanitizeExportValue(tool.input),
    },
    ...(message.model ? { model: sanitizeExportText(message.model) } : {}),
  };
}

function addImageEvent(
  turn: SessionTranscriptTurn,
  message: ChatMessage,
  nextSequence: () => number,
  warnings: Set<string>,
): void {
  if (!message.images?.length) return;
  turn.events.push({
    sequence: nextSequence(),
    type: 'image_result',
    timestamp: exportTimestamp(message.timestamp),
    images: message.images.map((image) => {
      const embedded = image.url.startsWith('data:') || image.url.startsWith('blob:');
      if (embedded) warnings.add('Embedded image bytes were omitted; image names remain in the event timeline.');
      return {
        name: sanitizeExportText(image.name),
        reference: embedded ? '[embedded media omitted]' : sanitizeExportText(image.url),
      };
    }),
  });
}

function visibleUserText(value: string): string {
  return replyDisplayText(stripInjectedRequestWrapper(stripRealtimeDelegationWrapper(stripBrowserMemory(value))).trim());
}

function sanitizeExportValue(value: unknown, key = '', depth = 0, seen = new WeakSet<object>()): unknown {
  if (SECRET_KEY_RE.test(key)) return '[REDACTED]';
  if (typeof value === 'string') return sanitizeExportText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_EXPORT_DEPTH) return '[depth limit]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_EXPORT_ARRAY_ITEMS)
      .map((item) => sanitizeExportValue(item, '', depth + 1, seen));
    if (value.length > items.length) items.push(`[${value.length - items.length} more items omitted]`);
    return items;
  }
  const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_EXPORT_OBJECT_KEYS);
  const result: Record<string, unknown> = {};
  for (const [childKey, child] of entries) {
    result[childKey] = sanitizeExportValue(child, childKey, depth + 1, seen);
  }
  if (Object.keys(value).length > entries.length) result.__truncated__ = true;
  return result;
}

function sanitizeExportText(value: string): string {
  const stripped = String(value || '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/((?<![?&])(?:["'])?\b(?:authorization|proxy-authorization|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|cookie)\b(?:["'])?\s*[:=]\s*)[^\r\n,;}\][\]{"']+/gi, '$1[REDACTED]')
    .replace(/\b(bearer|basic)\s+[^\s,;]+/gi, '$1 [REDACTED]')
    .replace(/\b(?:sk|xox[baprs]|gh[pousr])[-_][A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/https?:\/\/[^\s<>)[\]{}"']+/gi, (url) => redactUrl(url));
  if (stripped.length <= MAX_EXPORT_STRING_CHARS) return stripped;
  return `${stripped.slice(0, MAX_EXPORT_STRING_CHARS)}\n…[truncated]`;
}

function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_RE.test(key)) url.searchParams.set(key, '[REDACTED]');
    }
    return url.toString();
  } catch {
    return raw;
  }
}

function exportTimestamp(value: ChatMessage['timestamp']): string | null {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? sanitizeExportText(String(value)) : date.toISOString();
}

function normalizedTimestamp(value: string): string | null {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? sanitizeExportText(value) : date.toISOString();
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return JSON.stringify('[unserializable]');
  }
}
