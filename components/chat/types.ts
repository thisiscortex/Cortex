import type { ComputerBackend } from '@/lib/computer-backend';
import type { ReactNode } from 'react';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';
import type { SessionFeedbackTarget } from '../session-feedback/types';
import type { MergedTurnsBlockData } from './composites/MergedTurnsBlock';
import type {
  AskQuestion,
  ChatMessage,
  ChatMessageUsage,
  MessageChangeSummary,
  MessageImage,
  MessageSchedule,
  NativeAutomationTask,
  ToolUse,
} from '@/lib/types';
import type {
  ApprovalDecision,
  ApprovalUiDecision,
  EngineKind,
  PermissionMode,
} from '@/lib/engines/types';
import type { FixableErrorContext } from '../FixableErrorBlock';
import type {
  RealtimeExecutorThreadStarted,
  RealtimeVoiceFilterState,
} from '@/lib/voice/codex-realtime-client';
import type {
  VoiceApprovalStage,
} from '@/lib/voice/approval';
export type { NonVoiceTranscriptMarker } from '@/lib/voice/realtime-ui';
import type { RealtimePersonaId } from '@/lib/voice/persona';
import type { DiveBlockReason } from '@/lib/voice/dive-plan-gate';
import type { PonytailMode } from '@/lib/ponytail';
import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import type { LiveVoiceRequest } from './composer/useLiveVoiceRequest';
import type { SessionRewindTarget } from '@/lib/session-rewind/types';
import type { InstalledAppSourceContextValue } from '../installed-apps/types';
import type {
  VoiceCapability,
  VoiceDaemonErrorCode,
  VoiceInstallProgress,
  VoiceBridgeStatus,
  VoiceConversationState,
  VoiceFilterPreset,
  VoiceModePreference,
  VoiceNarrationVerbosity,
  VoiceTurnOptions,
} from '@/lib/voice/types';

export const INITIAL_RENDERED_MESSAGES = 200;
export const EARLIER_MESSAGE_PAGE_SIZE = 200;

export type LiveVoiceFailure = {
  message: string;
  code?: VoiceDaemonErrorCode;
  installCommand?: string;
  canAutoInstall?: boolean;
};

export type LocalVoiceRepairProgress = {
  state: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  phase: string;
  error?: string | null;
  stage?: import('@/lib/voice/types').VoiceTtsInstallStage;
  receivedBytes?: number;
  totalBytes?: number;
};

export interface MenuEntry {
  name: string;
  description: string;
  kind: 'command' | 'skill';
  source?: 'system' | 'personal' | 'user' | 'project' | 'app';
  action?: 'open-mcp' | 'open-plugin';
}

export type MentionListingError = {
  code: 'permission_denied' | 'not_found' | 'not_a_directory' | 'timeout' | 'unknown';
  path?: string;
};

export type MentionListingWarning = {
  code: 'partial';
  skipped: number;
};

export const SLASH_COMMANDS: MenuEntry[] = [
  { name: 'goal', description: 'Set a goal — keep working until the condition is met', kind: 'command' },
  { name: 'mcp', description: 'Manage MCP servers', kind: 'command', action: 'open-mcp' },
  { name: 'plugin', description: 'Manage plugins', kind: 'command', action: 'open-plugin' },
];

export type CliProvider = EngineKind;

export const VOICE_EXECUTOR_LABELS: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};

export const BUILTIN_COMMANDS: Record<CliProvider, MenuEntry[]> = {
  claude: [
    { name: 'code-review', description: 'Review the current diff for bugs and cleanup', kind: 'command' },
    { name: 'simplify', description: 'Simplify changed code', kind: 'command' },
    { name: 'verify', description: 'Run and verify a change works in the real app', kind: 'command' },
    { name: 'run', description: "Launch and drive the project's app", kind: 'command' },
    { name: 'security-review', description: 'Security review of pending changes', kind: 'command' },
    { name: 'init', description: 'Initialize a CLAUDE.md for the codebase', kind: 'command' },
    { name: 'review', description: 'Review a GitHub pull request', kind: 'command' },
    { name: 'loop', description: 'Run a prompt on a recurring interval', kind: 'command' },
    { name: 'schedule', description: 'Schedule cloud agents on a cron schedule', kind: 'command' },
    { name: 'claude-api', description: 'Reference for the Claude API / Anthropic SDK', kind: 'command' },
    { name: 'fewer-permission-prompts', description: 'Reduce permission prompts', kind: 'command' },
    { name: 'update-config', description: 'Configure Claude Code settings', kind: 'command' },
    { name: 'keybindings-help', description: 'Customize keyboard shortcuts', kind: 'command' },
  ],
  codex: [],
  meta: [],
  local: [],
  antigravity: [],
  grok: [],
  kimi: [],
};

export type Source = 'local' | 'cowork' | 'claude' | 'chatgpt' | 'antigravity' | 'grok' | 'kimi' | 'gemini' | 'grok-web' | 'callbot';

export type AssistantBrand = 'openai' | 'codex' | 'meta' | 'claude' | 'gemini' | 'grok' | 'kimi' | 'callbot';
export type SteeringUiState = 'idle' | 'submitting' | 'awaiting_approval' | 'queued' | 'applying';

export const BADGE: Record<Source, { label: string; className: string }> = {
  local: { label: 'CLI', className: 'source-badge local' },
  cowork: { label: 'Cowork', className: 'source-badge cowork' },
  claude: { label: 'Chat', className: 'source-badge claudeai' },
  chatgpt: { label: 'ChatGPT', className: 'source-badge claudeai' },
  antigravity: { label: 'Antigravity', className: 'source-badge antigravity' },
  grok: { label: 'Grok', className: 'source-badge grok' },
  kimi: { label: 'Kimi', className: 'source-badge local' },
  gemini: { label: 'Gemini', className: 'source-badge antigravity' },
  'grok-web': { label: 'Grok.com', className: 'source-badge grok' },
  callbot: { label: 'CallBot', className: 'source-badge local' },
};

export function isCliComposerSource(source: Source): boolean {
  return source === 'local' || source === 'antigravity' || source === 'grok' || source === 'kimi';
}

export interface ChatViewProps {
  /** Where a ChatGPT widget's own links open; the side chat passes the same. */
  onOpenWebUrl?: (url: string) => void | Promise<void>;
  title: string;
  /** The session's generated title has not arrived; the header shows a skeleton. */
  titlePending?: boolean;
  /** Saves a new session name from the header title; omitted when not renamable. */
  onRenameTitle?: (name: string) => Promise<void>;
  meta: string;
  source: Source;
  assistantBrand?: AssistantBrand;
  messages: ChatMessage[] | null;
  earlierMessageCount?: number;
  /** Worker-backed history has an opaque cursor but no safe visible-row count. */
  hasEarlierMessages?: boolean;
  /** Leading inherited fork rows are display-only and cannot own child actions. */
  readOnlyMessageCount?: number;
  /** Display-only turns merged in from a fork child, placed where they joined this conversation. */
  mergedTurns?: readonly MergedTurnsBlockData[];
  loadingEarlierMessages?: boolean;
  historyLoadProgress?: SessionTranscriptHistoryLoadProgress | null;
  onLoadEarlierMessages?: () => Promise<boolean>;
  loading: boolean;
  error: string | null;
  errorContent?: ReactNode;
  inlineErrorContent?: boolean;
  /** Recoverable turn failure, shown after the live tail with the transcript intact. */
  turnNotice?: ReactNode;
  errorContext?: Partial<FixableErrorContext> | null;
  onSelfFixError?: (signal: AbortSignal) => Promise<string | void>;
  transcriptWarnings?: string[];
  statusBadge?: ReactNode;
  overlayContent?: ReactNode;
  floatingContent?: ReactNode;
  onSendMessage?: (text: string, files?: File[], options?: VoiceTurnOptions) => Promise<void>;
  composerDisabled?: boolean;
  composerTextCommand?: { token: number; text: string; notice?: string };
  onComposerTextCommandConsumed?: (token: number) => void;
  attachmentsEnabled?: boolean;
  directAttachmentPicker?: boolean;
  onStopStreaming?: () => void;
  responding?: boolean;
  /** A send is still preparing (browser context, uploads); Stop can already cancel it. */
  sendPreparing?: boolean;
  observingExternalTurn?: boolean;
  /** Durable activity registry says this open local session is still running. */
  sessionWorking?: boolean;
  sessionMetadataReady?: boolean;
  steeringEnabled?: boolean;
  steeringState?: SteeringUiState;
  steeringError?: string | null;
  onSteerMessage?: (text: string) => Promise<void>;
  hideThinkingBubble?: boolean;
  chatDisabledReason?: string;
  inputGate?: ReactNode;
  emptyText?: string;
  welcome?: boolean;
  welcomeContent?: ReactNode;
  pendingApproval?: PendingApprovalPrompt | null;
  onApprovalDecision?: (decision: ApprovalUiDecision, answers?: Record<string, string[]>) => void;
  permissionMode?: PermissionMode;
  onPermissionModeChange?: (mode: PermissionMode, options?: { resetPermissions?: boolean }) => void | PermissionModeUpdateResult | Promise<void | PermissionModeUpdateResult>;
  permissionModeDisabled?: boolean;
  ponytailMode?: PonytailMode;
  nativePermissionPicker?: boolean;
  onCwdChange?: (value: string) => void;
  headerLeadingActions?: ReactNode;
  /** Passive session status shown outside the single Session tools trigger. */
  headerStatusActions?: ReactNode;
  /** A second line under the session name in the header (the Builder status). */
  headerSubline?: ReactNode;
  headerActions?: ReactNode;
  /** Secondary header actions, shown in the Session tools hub. */
  headerMoreActions?: ReactNode;
  nativeAutomationTarget?: {
    provider: 'claude' | 'codex' | 'meta' | 'local' | 'antigravity' | 'grok';
    slug: string;
    sessionId: string;
    title: string;
  };
  onStartNativeAutomationSetup?: () => void;
  /** Claude session that the header's Remote Control switch shares to claude.ai. */
  remoteControlTarget?: {
    slug: string;
    sessionId: string;
    title: string;
  };
  /** Local session the header's Send feedback entry reports on. */
  feedbackTarget?: SessionFeedbackTarget;
  composerActions?: ReactNode;
  /** Session-scoped project actions shown left of quota beneath the composer. */
  composerProjectActions?: ReactNode;
  composerFooter?: ReactNode;
  composerNotice?: ReactNode;
  reviewPanel?: ReactNode;
  /** True once the session cwd is confirmed to be inside a git repo; gates durable turn-history reads. */
  gitReviewAvailable?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  browserContext?: BrowserContextAttachment | null;
  computerMacroContext?: BrowserContextAttachment | null;
  focusKey?: string | null;
  composerInitialText?: string;
  composerInitialFiles?: readonly File[];
  conversationKey?: string | null;
  /** Monotonic renderer view identity; remounts transcript-only state on true navigation. */
  conversationEpoch?: number;
  // Set to the canonical key when the open conversation is adopted in place
  // (a draft/pending key becoming its real session key once the first turn
  // finishes). The composer keeps its typed text across that key change.
  composerAdoptionKey?: string | null;
  contextUsage?: ContextUsage | null;
  goalLiveStatus?: GoalLiveStatus | null;
  keepTurnsExpanded?: boolean;
  provider?: CliProvider;
  /** Canonical provider session candidate for HTML install provenance. */
  installedAppSource?: InstalledAppSourceContextValue | null;
  perspectiveTarget?: { provider: EngineKind; slug: string; sessionId: string } | null;
  skills?: SkillEntry[];
  onRefreshSkills?: () => void;
  onOpenMcp?: () => void;
  onOpenPlugin?: () => void;
  voiceNarration?: VoiceNarrationVerbosity;
  voiceMode?: VoiceModePreference;
  voiceName?: string | null;
  voiceProvider?: EngineKind;
  voiceSlug?: string;
  voiceFilter?: VoiceFilterPreset;
  voicePersona?: RealtimePersonaId;
  liveVoiceRequest?: LiveVoiceRequest | null;
  voiceComputerControl?: boolean;
  voiceComputerBackend?: ComputerBackend;
  voiceDraftIdRef?: { current: string | null };
  voiceComputerSaving?: boolean;
  onEnableComputerControlForVoice?: () => Promise<boolean>;
  diveBlockedReason?: DiveBlockReason | null;
  diveAccessBusy?: boolean;
  onRequestDiveAccess?: () => Promise<DiveBlockReason | null>;
  voiceObsidian?: boolean;
  voiceCapforge?: boolean;
  voiceCortexBuilder?: boolean;
  voiceSessionId?: string | null;
  /**
   * Durable ids for the Background tasks control. Unlike `voiceSessionId`, a
   * new session has them as soon as the provider identifies it, while its
   * first (possibly long, background-task-holding) turn is still running.
   */
  backgroundTaskSession?: { slug: string; sessionId: string } | null;
  voiceCwd?: string;
  voiceApproval?: VoiceApprovalPrompt | null;
  onVoiceApprovalDecision?: (id: string, decision: Extract<ApprovalUiDecision, 'allow' | 'deny' | 'approve_all'>) => void | boolean | Promise<void | boolean>;
  onRealtimeVoiceTurnCompleted?: () => void;
  onRealtimeVoiceCallStopped?: () => void;
  onRealtimeVoiceApproval?: (approval: RealtimeVoiceApproval | null) => void;
  onRealtimeVoiceThreadStarted?: (thread: RealtimeExecutorThreadStarted) => void | Promise<boolean>;
  onRealtimeBrowserOpened?: () => void;
  onExportTurn?: (turnIndex: number, userTimestamp?: string | number) => void;
  onForkTurn?: (cutoff: SessionForkMessageCutoff) => void;
  /** Forks the whole chat; offered when another app holds the session. */
  onForkChat?: () => void;
  onRewindTurn?: (target: SessionRewindTarget) => Promise<void> | void;
  surface?: 'workspace' | 'chat-hud' | 'chat-popup';
}

export interface MessageArrival {
  id: number;
  userCountBeforeSend: number;
}

export interface GoalLiveStatus {
  status: 'checking' | 'active' | 'achieved' | 'paused' | 'usage_limited';
  condition?: string;
  reason?: string;
  /** usage_limited only: the provider reset time (epoch seconds), when known. */
  resetsAt?: number;
  /** usage_limited only: the user stopped the turn, so nothing will auto-continue. */
  stopped?: boolean;
}

export interface SkillEntry {
  name: string;
  description: string;
  shortDescription?: string;
  source: 'system' | 'personal' | 'user' | 'project' | 'app';
}

export interface PendingApprovalPrompt {
  kind: 'command' | 'file' | 'tool' | 'plan' | 'question';
  title: string;
  command?: string;
  cwd?: string;
  reason?: string;
  body?: string;
  questions?: AskQuestion[];
  availableDecisions?: ApprovalUiDecision[];
}

export type RealtimeVoiceApproval = Omit<PendingApprovalPrompt, 'kind'> & {
  id: string;
  kind: Exclude<PendingApprovalPrompt['kind'], 'question'>;
};

export interface VoiceApprovalPrompt {
  id: string;
  kind: Exclude<PendingApprovalPrompt['kind'], 'question'>;
  title: string;
  command?: string;
  reason?: string;
  language: string;
  ready: boolean;
  acceptsVoiceReply: boolean;
  stage?: VoiceApprovalStage;
  challengeExpiresAt?: number;
  challengeNonce?: string;
  challengeCallGeneration?: number;
}

export interface PermissionModeUpdateResult {
  restartRequired: boolean;
}

export interface BrowserContextAttachment {
  count: number;
  label: string;
  detail: string;
  onClear?: () => void;
}

export interface ContextUsage {
  used: number;
  limit: number;
  source?: 'provider' | 'transcript-estimate';
  canCompact?: boolean;
  compacting?: boolean;
  compactError?: string | null;
  onCompact?: () => void;
}

export interface PendingFile {
  id: string;
  file: File;
  previewUrl?: string;
  isImage: boolean;
}

export type VoiceState = 'idle' | 'requesting' | 'recording' | 'transcribing';

export type NativeAutomationTarget = NonNullable<ChatViewProps['nativeAutomationTarget']>;
