import type { McpUiRef } from './mcp-ui';
import type { ComputerUsePresentation } from './computer-use-presentation';

export interface ToolUse {
  name: string;
  input: unknown;
  /** Provider tool-use id, used to match a tool result back to this call. */
  id?: string;
  /** An MCP-UI resource (`ui://…` HTML) this tool returned, cached by the
   * host and rendered in a sandboxed iframe. See lib/mcp-ui.ts. */
  ui?: McpUiRef;
  /** Ephemeral live presentation for the exact computer_use call. Screenshot
   * bytes stay in the bounded server cache; only this metadata reaches chat. */
  computerUse?: ComputerUsePresentation;
}

// Shape of an `AskUserQuestion` tool call's input, rendered as an interactive
// popup so the user can pick an answer (the choice is sent back as the next turn).
export interface AskQuestionOption {
  label: string;
  description?: string;
}
export interface AskQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: AskQuestionOption[];
}
export interface AskUserQuestionInput {
  questions: AskQuestion[];
}

// A non-image composer attachment named in a user prompt's "Attached files:"
// block. Only the name and the absolute local path; bytes are never served.
export interface MessageFile {
  name: string;
  path: string;
}

export interface MessageImage {
  name: string;
  url: string; // proxied URL the browser can load (see /api/claude/file/[uuid])
  generated?: boolean; // output of an image generation call, shown as the turn's result
}

// Shared presentation shape for ChatGPT-owned automations and Cortex-native
// scheduled turns. `owner` chooses the mutation path for the detail sheet.
export interface MessageSchedule {
  id: string; // ChatGPT jawbone id or Cortex native task UUID
  title: string;
  prompt: string;
  schedule: string; // raw iCal VEVENT/RRULE, e.g. "…RRULE:FREQ=DAILY;BYHOUR=10…"
  timingMode?: string; // e.g. "exact_schedule"
  timezone?: string; // e.g. "Asia/Saigon"
  isEnabled: boolean;
  lastRunTime?: string | null;
  nextRunTime?: string | null; // soonest upcoming fire time (ISO), when known
  owner?: 'chatgpt' | 'native'; // mutation path: remote backend or Electron main
  lastError?: string | null;
}

export interface NativeAutomationTask extends MessageSchedule {
  owner: 'native';
  provider: 'claude' | 'codex' | 'meta' | 'local' | 'antigravity' | 'grok';
  slug: string;
  sessionId: string;
  /** Dynamic-tool cron tasks start a new provider session on every fire. */
  freshSession?: boolean;
  cwd?: string;
  projectId?: string;
  model?: string;
  reasoning?: string;
  lastSessionId?: string | null;
  status: 'idle' | 'running';
  createdAt: string;
  updatedAt: string;
  lastAttemptTime?: string | null;
}

export interface MessageChangeFile {
  path: string;
  oldPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary?: boolean;
  diff?: string;
}

export interface MessageChangeSummary {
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
  files: MessageChangeFile[];
  state?: 'done' | 'stopped' | 'error';
  turnId?: string;
  undone?: boolean;
}

export interface ChatMessageUsage {
  model?: string;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite5m: number;
    cacheWrite1h: number;
    cacheWrite: number;
    total: number;
  };
  costUsd: number | null;
  unpricedTokens?: number;
  estimated?: boolean;
}

export type SubagentStatus = 'running' | 'waiting' | 'completed' | 'failed' | 'interrupted' | 'unknown';

export interface SubagentRef {
  id: string;
  provider: import('./subagent-support').SubagentProvider;
  name: string;
  label: string;
  agentType?: string;
  nickname?: string;
  parentId?: string;
  /** Muse's transcript ID differs from its parent-visible sub-agent ID. */
  childSessionId?: string;
  spawnToolUseId?: string;
  status: SubagentStatus;
  startedAt?: string;
  completedAt?: string;
  task?: string;
  taskEncrypted?: boolean;
  resultPreview?: string;
}

export interface SubagentEvent {
  kind: 'new_task' | 'spawned' | 'message_sent' | 'message_received' | 'waiting' | 'completed' | 'failed';
  agentId: string;
  text: string;
  encrypted?: boolean;
  /** Plain child result retained for parent-answer fallback; never an encrypted mailbox payload. */
  result?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Ephemeral remote-popup website snapshot; never written to provider history. */
  webArtifact?: { html: string; identity: string; widgets?: never }
    | { html?: never; identity: string; widgets: { html: string; identity: string; title: string; marker: string; blockId?: string }[] };
  /**
   * Ephemeral, non-enumerable identity attached by the paged transcript client.
   * It keeps mounted rows stable across polling and generation replacement and
   * is never serialized back into provider-owned history.
   */
  transcriptItemId?: string;
  // Primary model responsible for this assistant message/turn. Kept separate
  // from usage because providers do not always emit token accounting.
  model?: string;
  toolUses?: ToolUse[];
  images?: MessageImage[];
  files?: MessageFile[];
  changeSummary?: MessageChangeSummary;
  usage?: ChatMessageUsage;
  thinking?: string; // collapsed reasoning shown in a disclosure
  schedule?: MessageSchedule; // a ChatGPT scheduled-task chip attached to this turn
  phase?: string; // Codex transcript phase, e.g. commentary vs final_answer
  /** Provider-owned agent coordination, never an assistant answer. */
  subagentEvent?: SubagentEvent;
  timestamp?: string | number;
  // Ephemeral client metadata for an optimistic conversation-steering row.
  // Provider transcript readers do not persist or depend on these fields.
  clientMessageId?: string;
  steering?: boolean;
  // Renderer metadata projected from live realtime speech or the app-owned
  // voice archive. Provider transcript readers do not persist this hint.
  voice?: boolean;
  // Ephemeral renderer receipt order for interleaving partially reconciled
  // realtime overlays with provider-owned transcript rows.
  voiceOrder?: number;
}

// A file the user attached via the composer's "+" menu. The server persists
// the bytes and returns an absolute path the Claude CLI can read.
export interface UploadedFile {
  name: string;
  path: string;
  isImage: boolean;
}

export interface Conversation {
  title: string | null;
  messages: ChatMessage[];
  subagents?: SubagentRef[];
  // Read-only provider lifecycle metadata. `activeTurn` means the provider's
  // persisted transcript records a started turn without a later terminal
  // event; it does not imply Cortex owns or can stop that turn. `revision` is
  // an opaque cache validator for provider-owned transcript changes.
  activeTurn?: boolean;
  revision?: string;
}

export interface ProjectSession {
  sessionId: string;
  title: string;
  derivedTitle?: string;
  mtime: number;
  contactName?: string;
}

export interface Project {
  slug: string;
  label: string;
  derivedLabel?: string;
  sessions: ProjectSession[];
  /** WhatsApp multi-account presentation metadata derived by the host. */
  messengerAccountLabel?: string;
}

export interface CoworkSessionSummary {
  id: string;
  accountId: string;
  projectId: string;
  title: string;
  initialMessage: string;
  mtime: number;
}

export interface ClaudeConversationSummary {
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
  /** Account-wide search excerpt; absent from the ordinary recent list. */
  searchPreview?: string;
}

// A chatgpt.com web conversation, fetched read-only via the Codex Bearer token.
// Account-wide search additionally supplies a bounded matching excerpt; recent
// sidebar pages omit it because they only expose title/timestamp metadata.
export interface CodexConversationSummary extends ClaudeConversationSummary {
  searchPreview?: string;
}
