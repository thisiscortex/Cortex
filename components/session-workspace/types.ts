import type { ChatMessage } from '@/lib/types';
import type { TurnLimitCode } from '@/lib/turn-limit/turn-limit';
import type { EngineKind, ContextStatus } from '@/lib/engines/types';
import type { PendingApprovalShape } from '@/lib/session-stream-events';
import type { VoiceTurnOptions } from '@/lib/voice/types';
import type { UpdateStatus } from '@/lib/app-updater';
import type { BrowserSnapshot } from '../InternalBrowser';
import type { Source, BrowserContextAttachment, VoiceApprovalPrompt } from '../ChatView';
import type { ImportedConversationDraftSummary } from './conversationImport';
import type { SessionForkOmissionSummary } from '@/lib/session-fork/types';
import type { FeatureIncident } from '@/lib/self-debug/features';
import type { ConversationViewOwner } from './conversationViewOwner';

/** `autoreply` is the shared messenger tab: it lists the sessions of every
 *  installed auto-reply sidecar (WhatsApp, Telegram) in one place, because each
 *  sidecar already groups its own transcripts under its own project. */
export type Tab = 'autoreply' | 'callbot' | 'chat' | 'local';

export type Provider = EngineKind;

export type UnattendedProvider = Extract<Provider, 'claude' | 'codex' | 'local'>;

export type ToolingProvider = 'claude' | 'codex' | 'meta' | 'local';

export type SteeringUiState = 'idle' | 'submitting' | 'awaiting_approval' | 'queued' | 'applying';

export interface ForkLineageUi {
  readonly forkId: string;
  readonly source: { readonly provider: Provider; readonly slug: string; readonly sessionId: string; readonly title: string };
  readonly inheritedMessages: readonly ChatMessage[];
  readonly inheritedMessageCount: number;
  readonly earlierCursor: number | null;
  readonly omissions?: SessionForkOmissionSummary;
}

export type ActiveLocalSession = {
  provider: Provider;
  sessionId: string;
};

/** Shared contracts for panels that can open or create a workspace chat. */
export type OpenChat = (
  key: string,
  base: {
    title: string;
    meta: string;
    cwd?: string;
    source: Source;
    forkLineage?: ForkLineageUi;
    url: string;
    reload?: boolean;
    reloadMs?: number;
    sendUrl?: string;
    initialMessages?: ChatMessage[];
    initialWarnings?: string[];
  },
  adoption?: {
    sourceOwner: ConversationViewOwner;
    tail?: 'clear' | 'move';
  },
) => void;

export type OpenChatBase = Parameters<OpenChat>[1];

/** Client-safe shape returned by the Codex attachment upload route. */
export interface CodexUploadedFile {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  width?: number;
  height?: number;
}

export type OpenDraftChat = (
  key: string,
  base: {
    title: string;
    meta: string;
    cwd?: string;
    source: Source;
    initialMessages?: ChatMessage[];
    forkLineage?: ForkLineageUi;
    initialComposerText?: string;
    initialComposerFiles?: File[];
    draftImportSummary?: ImportedConversationDraftSummary;
  },
  create: (
    message: string,
    files?: File[],
    browserMemory?: string,
    browserWorkspaceOwner?: string,
    onApproval?: (approval: PendingApprovalShape) => void,
    computerControl?: boolean,
    obsidian?: boolean,
    rea?: boolean,
    voiceOptions?: VoiceTurnOptions,
    onStream?: (msg: any) => void,
    cortexBuilder?: boolean,
    capforge?: boolean,
    // Detaches the renderer from the creation stream; never a provider Stop.
    signal?: AbortSignal,
  ) => Promise<{ key: string; base: OpenChatBase }>,
) => void;

export type RequestedSideChatConversation = {
  id: string;
  name: string;
  nonce: number;
};

export interface LocalTurnRenderer {
  handle(msg: any): void;
  complete(reply: string, model?: unknown): void;
  interjectUserMessage(input: { text: string; clientMessageId: string; timestamp: string }): void;
  beginAssistantAfterSteer(clientMessageId: string): void;
  finish(): Promise<void>;
  cancel(): void;
  snapshot(): ChatMessage[];
}

export interface ActiveStreamControl {
  turnId: string | null;
  interruptUrl: string;
  steerUrl: string;
  provider: Provider;
  startKey: string | null;
  sendToken: string;
}

export interface RendererMessageSendLease {
  token: string;
  kind: 'existing' | 'draft';
  startKey: string | null;
}

export interface RendererMessageSendGate {
  tryAcquire(kind: RendererMessageSendLease['kind'], startKey: string | null): RendererMessageSendLease | null;
  owns(lease: RendererMessageSendLease): boolean;
  release(lease: RendererMessageSendLease): boolean;
  /** Drops the current lease without ending its send, so the view can move on. */
  detach(): RendererMessageSendLease | null;
}

export interface RemoteResumeObservation {
  sessionId: string;
  provider: Provider | null;
  eventId: string | null;
}

export type ViewToggleKey = 'terminal' | 'browser' | 'simulator' | 'changes' | 'whatsapp' | 'telegram' | 'remoteResume';

export interface BrowserExtensionRuntimeInfo {
  folderId: string;
  electronId?: string;
  enabled: boolean;
  name: string;
  version: string;
  popupUrl?: string;
  optionsUrl?: string;
  iconUrl?: string;
  hasAction: boolean;
  openInTab?: boolean;
  badgeText?: string;
  badgeColor?: string;
  badgeIcon?: string;
}

export type BrowserExtensionRecord = {
  id: string;
  extensionId?: string;
  source?: string;
  sourceUrl?: string;
  name: string;
  version: string;
  description?: string;
  chromeWebStoreId?: string;
  packageHashSha256?: string;
  enabled: boolean;
  loaded: boolean;
  permissions?: string[];
  hostPermissions?: string[];
  installWarnings?: string[];
  compatibility?: {
    status: 'supported' | 'partial' | 'blocked';
    missingApis: string[];
    unsupportedManifestKeys: string[];
    warnings: string[];
  };
  path: string;
};

export type MetaModelApiStatus = {
  enabled: boolean;
  configured: boolean;
  mode: 'api_key' | 'subscription';
  source: 'environment' | 'config' | 'subscription' | 'none';
  lastValidatedAt?: string;
  lastValidatedModel?: string;
  muse?: {
    installed: boolean;
    connected: boolean;
    reason?: 'muse_not_installed' | 'muse_login_required' | 'muse_host_unavailable';
    subscription: null | {
      tier: string;
      observedAtMs: number;
      window: { usedPercent: number; resetsAtMs: number; windowDurationMins: number };
      weekly: { usedPercent: number; resetsAtMs: number };
    };
  };
};

export type MetaModelApiStatusPhase = 'checking' | 'ready' | 'error';

export type AgentConfigSaveState = {
  status: 'saving' | 'error';
  operation: 'model' | 'reasoning' | 'fastMode';
  message?: string;
};

export type AiTraderStatus = {
  id: string;
  available: boolean;
  installed: boolean;
  loaded: boolean;
  open: boolean;
  version: string;
  cancelled?: boolean;
  monitorUrl?: string;
};

export type W3iHedgeFundStatus = {
  id: string;
  available: boolean;
  installed: boolean;
  open: boolean;
  version: string;
  surface?: string;
  cancelled?: boolean;
};

export type SweetWalletDashboardStatus = W3iHedgeFundStatus & { readOnly?: boolean };
export type ReportWebStatus = SweetWalletDashboardStatus & { remoteOrigin?: string };

export type PostizCaptureCompletion = {
  id: number;
  provider: string;
  values: Record<string, string>;
};

export type CrmOauthCaptureCompletion = {
  id: number;
  provider: 'google' | 'microsoft';
  values: Record<string, string>;
};

export interface BrowserPromptContext {
  prompt: string;
  browserMemory?: string;
  actionMacroMemory?: string;
  contextMemory?: string;
  workspaceOwner?: string;
  attached: boolean;
  notice?: string;
  snapshot?: BrowserSnapshot;
  /** Context left out of `browserMemory` because this chat already received it. */
  withheldContextMemory?: string;
}

export interface ActionMacroSummary {
  name: string;
  createdAt?: string;
  durationMs?: number;
  stepCount: number;
  stopReason?: string;
  error?: string;
}

export interface ActionMacroStep {
  delayMs?: number;
  tool?: string;
  args?: Record<string, unknown>;
}

export interface ActionMacroRecording {
  version?: number;
  name: string;
  createdAt?: string;
  endedAt?: string;
  durationMs?: number;
  platform?: string;
  stopReason?: string;
  meta?: Record<string, unknown>;
  steps: ActionMacroStep[];
}

export interface ActionMacroPermissionPrompt {
  kind: 'accessibility' | 'inputMonitoring';
  settingsPane?: 'accessibility' | 'inputMonitoring';
  status?: string;
  step?: 1 | 2;
  title: string;
  message: string;
  detail: string;
}

export interface ComputerMacroContextAttachment extends BrowserContextAttachment {
  name: string;
  promptMemory: string;
}

export interface ChatState {
  title: string;
  meta: string;
  cwd?: string;
  source: Source;
  forkLineage?: ForkLineageUi;
  /** A known fork's inherited messages are still loading; hold its messages so both appear together. */
  forkLineagePending?: boolean;
  messages: ChatMessage[] | null;
  loading: boolean;
  error: string | null;
  /** The current error came from opening/reading saved session history, not a turn action. */
  sessionLoadError?: boolean;
  warnings?: string[];
  errorCode?: string;
  /** The last turn hit a context or capacity limit; shown under the transcript, not instead of it. */
  turnLimit?: { code: TurnLimitCode; message: string; text: string; files?: File[]; answered: boolean };
  diagnosticIncident?: FeatureIncident;
  actionUrl?: string;
  retryUrl?: string;
  composerInitialText?: string;
  composerInitialFiles?: File[];
  draftImportSummary?: ImportedConversationDraftSummary;
  providerTurnActive?: boolean;
  /** Complete canonical worker window plus fresh settings, not a cached preview. */
  transcriptReady?: boolean;
  /** Worker-backed lifecycle is tri-state; unavailable is never inferred inactive. */
  providerTurnLifecycle?: 'active' | 'inactive' | 'unavailable';
  page?: ChatPageState;
  /** Worker-paged transcript: older pages of this session are not loaded yet. Undefined for other sources. */
  workerEarlierPending?: boolean;
}

export interface ChatPageState {
  baseUrl: string;
  pageStart: number;
  totalMessages: number;
  estimatedContextTokens: number;
  loadingEarlier: boolean;
  /** Next older worker-page cursor; absent keeps the legacy before-based reader. */
  workerCursor?: string | null;
}

export interface ContextControlState extends ContextStatus {
  key: string;
  compacting: boolean;
  compactError: string | null;
}

export interface BrowserWebSendRecovery {
  key: string;
  message: string;
  priorUserCount: number;
}

export interface SessionPagePayload {
  pageStart: number;
  pageEnd: number;
  totalMessages: number;
  nextBefore: number | null;
  estimatedContextTokens: number;
}

export type PendingApproval = PendingApprovalShape;

/** Voice confirmations intentionally exclude structured user questions. */
export type VoiceEligibleApproval = Omit<PendingApproval, 'kind'> & {
  kind: Exclude<PendingApproval['kind'], 'question'>;
};

export type PendingVoiceApproval = VoiceEligibleApproval & VoiceApprovalPrompt;

export interface UpdateData {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  status: UpdateStatus;
}

export type VoiceTtsKeyProvider = 'elevenlabs' | 'openai';

export interface SessionStartContext {
  setResponding: (responding: boolean) => void;
}

export interface SessionStarter {
  title: string;
  source: Source;
  create: (ctx: SessionStartContext) => Promise<{ key: string; base: OpenChatBase }>;
}

export type StartSession = (text: string, descriptor: SessionStarter) => void;

export type AppStoreSubscription = {
  configured: boolean;
  checkoutConfigured: boolean;
  subscribed: boolean;
  status: string | null;
  expiresAt: string | null;
  cancelAtPeriodEnd: boolean;
  manageUrl: string | null;
  checkedAt: string;
  authoritative: boolean;
  error?: string;
};

export interface SessionMenuState {
  x: number;
  y: number;
  sessionId: string;
  key: string;
}

export interface ProjectMenuState {
  x: number;
  y: number;
}
