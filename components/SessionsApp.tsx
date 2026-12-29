'use client';
import { useComputerControlPreference } from '@/components/useComputerControlPreference';
import { useOpenHudConversation } from '@/components/chat-hud/useOpenHudConversation';
import { requestDive } from '@/lib/voice/dive-menu';
import { browserContextDedupeKey } from '@/lib/browser-context-dedupe';
import { useMcpSessionDraft } from './session-workspace/hooks/useMcpSessionDraft';
import { useSidebarAgent } from './session-workspace/hooks/useSidebarAgent';
import { useSidebarDragAutoScroll } from './session-workspace/hooks/useSidebarDragAutoScroll';
import { registerSidebarFolder, placeNewSidebarSession, sidebarFolderForSession } from './session-workspace/hooks/useSidebarFolders';
import type { SidebarProject } from './session-workspace/sidebarFolders';
import { useLastActiveWorkingDirectory } from './session-workspace/hooks/useLastActiveWorkingDirectory';

import { readSessionRuntime } from './session-workspace/sessionRuntimePoller';
import { preserveTurnChangeSummaries } from './session-workspace/preserveChangeSummaries';


import {useLocalTurnRenderer} from './session-workspace/hooks/useLocalTurnRenderer';
import { clearSubagentClientCaches } from './subagents/cacheControl';

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import ComposerQuota from './composer-quota/ComposerQuota';
import MiniAppSessionBar from './installed-apps/MiniAppSessionBar';
import {adoptMiniAppProject, useMiniAppOrigin} from './cortex-builder/mini-app/miniAppProjects';
import {useMiniAppAgentWorkspace} from './installed-apps/useMiniAppAgentWorkspace';
import {MiniAppStatusLine} from './installed-apps/MiniAppStatusLine';
import {projectSlugForCwd} from '@/lib/project-label';
import {useMiniAppSession} from './installed-apps/useMiniAppSession';
import QuotaSwitchBanner from './composer-quota/QuotaSwitchBanner';
import DiskSpaceBanner from './disk-warning/DiskSpaceBanner';
import NetworkStatusBanner from './network-status/NetworkStatusBanner';
import FolderAccessBanner from './folder-access/FolderAccessBanner';
import { FOLDER_ACCESS_DENIED_CODE, isFolderAccessDeniedError } from '@/lib/folder-access/area';
import { isDiskFullError } from '@/lib/disk-space/enospc';
import { isTurnLimitCode } from '@/lib/turn-limit/turn-limit';
import TurnLimitNotice from './turn-limit/TurnLimitNotice';
import { diskStore } from './disk-warning/disk-store';
import QuotaContinuationCoordinator from './composer-quota/QuotaContinuationCoordinator';
import { prepareQuotaContinuation } from './composer-quota/prepareQuotaContinuation';
import type {ChatMessage, MessageChangeSummary, NativeAutomationTask, Project, UploadedFile,} from '@/lib/types';
import { bridgeLocalPreview, isImageFile, localPreviewMessage, retainLatestSubmittedImages, sentAttachmentMessage } from './chat/sentAttachments';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { registerDraftNotificationOwner } from './task-notifications/registerDraftNotificationOwner';
import {composerDraftKey, useAppStore} from '@/lib/stores/app-store';
import {readThemePreference, type ThemePreference, writeThemePreference} from '@/lib/theme-preference';
import {ACTIVE_PRODUCT_ID, ACTIVE_PRODUCT_PROFILE} from '@/lib/product/profile';
import {handoffAppStoreCheckout} from '@/lib/appstore-checkout-handoff';
import {
  type AgentModelOption,
  CLAUDE_UPGRADE_URL,
  FALLBACK_AGENT_MODEL_OPTIONS,
  fallbackModelOption,
  getAgentContextWindow,
  normalizeAgentModel,
  normalizeReasoning,
  sanitizeProviderFastModeCapability,
} from '@/lib/agent-config';
import type {ApprovalUiDecision, ContextStatus, PermissionMode, ReasoningLevel} from '@/lib/engines/types';
import {ENGINE_KINDS} from '@/lib/engines/types';
import {stripBrowserMemory} from '@/lib/browser-memory';
import { attachChatGptInlineReply, chatGptTranscriptUrl, readChatGptInlineReply } from './web-conversations/chatGptInlineWidgets';
import {
  DEFAULT_PONYTAIL_MODE,
  normalizePonytailMode,
  ponytailSupportedForProvider,
  type PonytailMode,
} from '@/lib/ponytail';
import type {ResponseStyleSessionOverride} from '@/lib/response-style/types';
import {createReveal} from '@/lib/chat-reveal';
import {clearLiveTurnTail, moveLiveTurnTail} from '@/lib/live-turn-tail';
import {sessionActivityKey} from '@/lib/session-activity';
import {
  latestSessionTranscriptPageLegacyProjection,
  type SessionTranscriptPageClientPayload,
} from '@/lib/session-transcripts/page-client';
import apiClient from '@/lib/api-client';
import { whopReceiptIdFromCheckoutSuccessUrl } from './appstore/whopCheckoutReceipt';
import { BUILDER_PASS_OFFER_EVENT, type BuilderPassStatus } from './cortex-builder/mini-app/useBuilderPass';
import { SEND_STOPPED_BEFORE_DELIVERY_CODE } from '@/lib/codex-external-turn';
import {useClaudeCliLoginStatus} from '@/components/provider-onboarding/useClaudeCliLoginStatus';
import {OPEN_PROVIDER_SIGN_IN_EVENT, PROVIDER_SIGNED_OUT_EVENT} from '@/components/provider-signout/events';
import { EXTERNAL_SESSION_ACTIVE_CODE, externalSessionActiveMessage, supportsExternalTranscriptObservation } from '@/lib/external-session-observation';
import { supportsSessionRemoteControl } from '@/lib/claude-remote-control/types';
import {
  DEFAULT_REALTIME_PERSONA,
  normalizeRealtimePersona,
  type RealtimePersonaId,
  voiceFilterForRealtimePersona
} from '@/lib/voice/persona';
import {openExternalUrl} from '@/lib/browser-actions';
import {
  ModalsContainer,
  ProviderAuthCard,
  isProviderAuthCardBlocking,
  GoalLoopControls,
  WorkspaceSplitPane,
  useWorkspaceKeyboardShortcuts,
} from './session-workspace';
import { FilePreviewErrorBar } from './file-preview/FilePreviewErrorBar';
import { useFilePreviewHandlers } from './file-preview/useFilePreviewHandlers';
import ChangeReviewPanel from './git-review/ChangeReviewPanel';
import ChatChangeReviewPanel from './git-review/ChatChangeReviewPanel';
import ChatPanel from './web-conversations/ChatPanel';
import WebHistoryConversationError from './web-conversations/WebHistoryConversationError';
// REVERTED from dynamic (Unit 8): these popups render ChatBody, which
// pulls the git-review closure into their chunk; the packaged release
// contract requires that closure to live only in the main chunk.
import ChatGptPopup from './web-conversations/ChatGptPopup';
import DotsDock from './dots/DotsDock';
import ClaudePopup from './web-conversations/ClaudePopup';
import dynamic from 'next/dynamic';

// Split from the main client bundle: the messenger controls (and their
// exclusive deps) load after first paint instead of with it. Mount
// semantics are unchanged — still inside `{sidebarOpen && ...}`.
// The loading placeholder keeps the exact SSR shape (an empty
// `.sidebar-controls` wrapper carries an 8px bottom margin): with all
// panels hidden this is pixel-identical to today, so no flash/shift.
const BotControl = dynamic(() => import('./BotControl'), {
  ssr: false,
  loading: () => <div className="sidebar-controls" aria-hidden="true" />,
});
import { ConversationReplyControl } from './messengers/ConversationReplyControl';
import { CallbotChatPane } from './callbot/CallbotChatPane';
import { CallbotSessionsPanel } from './callbot/CallbotSessionsPanel';
import { useCallbotSessions } from './callbot/useCallbotSessions';
import {isCortexBuilderWorkspacePath, isMessengerProject, isTelegramProject, isWhatsAppProject, ProjectGroup} from './session-workspace/ProjectGroup';
import { localSessionReadOnly } from './session-workspace/localSessionReadOnly';
import { SessionSideChatHeaderButton } from './session-side-chat';
import { toggleSessionSideChatIfAvailable, useSessionSideChatWorkspace } from './session-side-chat/useSessionSideChatWorkspace';
import { cleanupSessionWorkbenchOwner } from './session-workbench';
import {
  activateSessionWorkbenchTab,
  currentBrowserWorkspaceOwner,
  getSessionWorkbench,
  openSessionWorkbenchTab,
} from '@/lib/session-workbench';
import {LocalPanel} from './session-workspace/LocalPanel';
import {RecentsHeading} from './session-workspace/RecentsHeading';
import {BuilderStatusBadge} from './cortex-builder/BuilderStatusBadge';
import {BuilderSessionBar} from './cortex-builder/BuilderSessionBar';
import {SessionAppsToolbar} from './session-apps/SessionAppsToolbar';
import {sessionAppFolder} from './session-apps/newMiniAppPrompt';
import type {BuilderTargetRequest} from './cortex-builder/builderFlow';
import {downloadSessionTranscript} from './session-workspace/downloadSessionTranscript';
import {createSessionStreamed, readNdjson} from './session-workspace/createSessionStream';
import { isPermissionCard } from './session-workspace/permissionCard';
import {
  cliSourceForProvider,
  isAgentCliSource,
  isAntigravityReadOnlySessionId,
  isProvider,
  isSubscriptionCliProvider,
  providerControlLabel,
  providerFromLocalSendUrl,
  providerLabel,
  providerMark,
  PROVIDERS,
  providerTabClass,
  supportsMcpTools,
  UNATTENDED_PROVIDERS,
} from './session-workspace/providerInfo';
import {
  CLAUDE_CLI_LOGIN_REQUIRED_CODE,
  isAntigravityCliLoginRequired,
  isAntigravityCliNotInstalled,
  isClaudeCliLoginRequired,
  isClaudeDesktopRequiredCode,
  isCodexCliLoginRequired,
  isGrokCliLoginRequired,
  isGrokCliNotInstalled,
  isKimiCliLoginRequired,
  isKimiCliNotInstalled,
  isKimiCliPurchaseRequired,
  isProviderApiKeyInvalid,
} from './provider-onboarding/cliErrorPredicates';
import {AgentControls} from './session-workspace/AgentControls';
import { ComposerMenuGroup } from './chat/composer/ComposerMenuGroup';
import {KnowledgeGraphSyncButton} from './session-workspace/KnowledgeGraphSyncButton';
import {ProviderSelector} from './session-workspace/ProviderSelector';
import {
  MetaModelApiInputGate,
  MetaModelApiSessionError,
} from './session-workspace/MetaModelApiControls';
import {CapForgeToggle, ComputerControlToggle, ObsidianToggle} from './session-workspace/SessionCapabilityToggles';
import { PointerContextToggle } from './pointer-context/PointerContextToggle';
import { pointerContextSupported, usePointerContextSetting, usePublishPointerContextActive } from './pointer-context/usePointerContextSetting';
import { pointerContextEnabled } from '@/lib/pointer-context/settings';
import {ReaToggle} from './session-workspace/ReaToggle';
import {ChromeDevToolsTargetControl} from './browser-devtools/ChromeDevToolsTargetControl';
import {PonytailModeControl} from './ponytail/PonytailModeControl';
import {ResponseStyleControl} from './response-style';
import { REA_APP_ID, reaSupportedForProvider } from '@/lib/rea';
import { hasActiveAppStoreSubscription } from './appstore/subscriptionUi';
import {ConversationImportFloatingStack} from './session-workspace/ConversationImportFloatingStack';
import {ImportedConversationDraftSummaryCard} from './session-workspace/ImportedConversationDraftSummaryCard';
import {NewLocalSession} from './session-workspace/NewLocalSession';
import {ProjectDirectoryChoiceDialog} from './session-workspace/ProjectDirectoryChoiceDialog';
import {projectDirectoryConflictCandidates} from './session-workspace/projectDirectoryChoice';
import {ContinueInCliButton} from './session-workspace/ContinueInCliButton';
import {WorkerTranscriptChatBridge} from './session-workspace/WorkerTranscriptChatBridge';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';
import {useSessionCatalog} from './session-workspace/hooks/useSessionCatalog';
import { useRemoteResumeSync } from './session-workspace/hooks/useRemoteResumeSync';
import { codexSessionPageUrl, workerSessionPageCursorUrl, workerSessionPageUrl } from './session-workspace/sessionPageUrls';
import { isReattachedTurnControl, useRunningTurnReattach } from './session-workspace/hooks/useRunningTurnReattach';
import { shouldObserveWorkerTranscript, type ReattachedTurnView } from './session-workspace/workerTranscriptPolicy';
import { usePendingSessionRows } from './session-workspace/hooks/usePendingSessionRows';
import { mergePendingSessionRows, pendingGeneratedTitle, sessionTitlePending } from './session-workspace/pendingSessionRows';
import {readSessionOpenPreview, rememberSessionOpenPreview, forgetSessionOpenPreview, fetchOpeningSessionPreview, fetchOpeningWorkerPage} from './session-workspace/sessionOpenPreview';
import { beginSessionOpenTiming, useSessionOpenTiming } from './session-workspace/hooks/useSessionOpenTiming';
import { useSessionAuxiliaryReady } from './session-workspace/hooks/useSessionAuxiliaryReady';
import { useProviderModelDiscovery } from './session-workspace/hooks/useProviderModelDiscovery';
import { useSessionGoalRead } from './session-workspace/hooks/useSessionGoalRead';
import { useTaskNotificationActivation,OPEN_SESSION_EVENT} from './session-workspace/hooks/useTaskNotificationActivation';
import type { TaskNotificationSidebarRevealRequest } from './session-workspace/hooks/useRequestedSessionReveal';
import { useTaskNotificationFocusedAttention } from './session-workspace/hooks/useTaskNotificationFocusedAttention';
import { useTaskNotificationPermissionOnboarding } from './task-notifications/useTaskNotificationPermissionOnboarding';
import { useSweetOnboarding } from './sweet-onboarding/useSweetOnboarding';
import { useDesktopAnalytics } from './analytics/useDesktopAnalytics';
import ProductNavigationEntries from './product-nav/ProductNavigationEntries';
import { NotificationToast } from './task-notifications/NotificationToast';
import { useSessionActivity } from './session-workspace/hooks/useSessionActivity';
import {useUnseenFinishedSessions} from './session-workspace/hooks/useUnseenFinishedSessions';
import { useSessionAttention } from './session-workspace/hooks/useSessionAttention';
import { useOpenChatPopup } from './chat-popup/useOpenChatPopup';
import type { ChatLockBridge } from './chat-lock/types';
import { useSessionApprovalSync } from './secondary-chat/useSessionApprovalSync';
import {ForkSessionDialog, type ForkSessionSource, type PreparedForkDraft} from './session-fork/ForkSessionDialog';
import { requestSessionRewind } from './session-rewind/requestSessionRewind';
import { messagesBeforeRewind } from './session-rewind/rewindPreview';
import type { SessionRewindTarget } from '@/lib/session-rewind/types';
import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import { SESSION_REWIND_IN_PLACE } from '@/lib/session-rewind/capabilities';
import {CONTINUE_CONVERSATION_PROMPT, ContinueSessionDialog, type ContinueSessionSource, type PreparedContinuation} from './session-continue/ContinueSessionDialog';
import { prepareSessionHandoff } from './session-handoff/prepareSessionHandoff';
import { isSessionHandoffEvent, type SessionHandoffEvent } from './session-workspace/sessionHandoff';
import { handleComposerRequestEvent, isComposerOpenFilesEvent } from './session-workspace/composerRequest';
import { isSessionRenameAppliedEvent, isSessionRenameFailedEvent, isSessionRenameRequestEvent } from './session-workspace/sessionRename';
import { useActiveSessionRename } from './session-workspace/hooks/useActiveSessionRename';
import { useAgentSessionRename, type AgentSessionRenameDeps } from './session-workspace/hooks/useAgentSessionRename';
import {ForkLineageButton} from './session-fork/ForkLineageButton';
import {MergeIntoParentButton} from './session-fork/MergeIntoParentButton';
import {DiscardForkDraftButton} from './session-fork/DiscardForkDraftButton';
import {PendingMergeBanner} from './session-fork/PendingMergeBanner';
import {usePendingMerge} from './session-fork/usePendingMerge';
import {mergedTurnsFromHistory} from './session-fork/mergedTurns';
import {forkLineageMessages, forkLineagePresentation, forkParentChat} from './session-fork/lineage';
import {hasForkTargetLink, removePreparedForkDraft, restoreLatestPreparedForkDraft, saveForkTargetLink, savePreparedForkDraft} from './session-fork/targetLinks';
import {useForkLineagePaging} from './session-fork/useForkLineagePaging';
import {EMPTY_FORK_INFO, forkTitle, type ForkInfoMap} from './session-fork/forkTree';
import {loadForkLineageForOpen, peekForkLineage} from './session-fork/forkLineageOpen';
import {workerTranscriptLifecycleBlocksSend} from './session-workspace/workerTranscriptControl';
import {attachBrowserContextToPrompt} from './session-workspace/attachBrowserContextToPrompt';
import {
  clampNumber,
  loadStoredBool,
  loadStoredNumber,
  saveStoredBool,
  saveStoredNumber
} from './session-workspace/storage';
import {
  type ContinuationProvider,
  conversationImportDraftSummary,
  conversationImportKey,
  type ConversationImportOperation,
  conversationImportResultStatus,
  type ConversationProjectImportEvent,
  type ConversationProjectImportResult,
  createConversationImportOperation,
  type ImportedConversationDraftSummary,
} from './session-workspace/conversationImport';
import {canOpenMcpCommand, supportsMcpManager, mcpManagerViewForCommand} from './session-workspace/mcpManagerCommands';
import {type GoalUiState, normalizeGoalUiState} from './session-workspace/goalUiState';
import {
  assistantBrandForKey,
  cliProviderForKey,
  GIT_REVIEW_AVAILABILITY_CONTRACT,
  gitReviewAvailabilityUrl,
  gitReviewUrlFromSessionUrl,
  localSessionIdsFromSendUrl,
} from './session-workspace/sessionIdentity';
import {installedAppSourceForSession} from './session-workspace/installedAppSource';
import {metaReadyForDefault, persistDefaultProvider} from './session-workspace/providerPersistence';
import {estimateContextTokens} from './session-workspace/contextTokens';
import {ActionMacroButton} from './session-workspace/ActionMacroButton';
import {
  adoptConversationView as adoptOwnedConversationView,
  initialConversationView,
  replaceConversationView as replaceOwnedConversationView,
  sameConversationViewOwner,
  updateOwnedConversationView,
  type ConversationViewOwner,
  type ConversationViewUpdate,
} from './session-workspace/conversationViewOwner';
import type {
  ActionMacroPermissionPrompt,
  ActionMacroRecording,
  ActionMacroStep,
  ActionMacroSummary,
  ActiveLocalSession,
  ActiveStreamControl,
  AgentConfigSaveState,
  AiTraderStatus,
  AppStoreSubscription,
  BrowserExtensionRecord,
  BrowserExtensionRuntimeInfo,
  BrowserPromptContext,
  BrowserWebSendRecovery,
  ChatState,
  CodexUploadedFile,
  ComputerMacroContextAttachment,
  ContextControlState,
  CrmOauthCaptureCompletion,
  LocalTurnRenderer,
  MetaModelApiStatus,
  MetaModelApiStatusPhase,
  OpenChat,
  OpenChatBase,
  OpenDraftChat,
  PendingApproval,
  PendingVoiceApproval,
  PostizCaptureCompletion,
  Provider,
  RemoteResumeObservation,
  RendererMessageSendGate,
  RendererMessageSendLease,
  RequestedSideChatConversation,
  SessionPagePayload,
  StartSession,
  SteeringUiState,
  Tab,
  ToolingProvider,
  UnattendedProvider,
  VoiceEligibleApproval,
  ViewToggleKey,
  VoiceTtsKeyProvider,
  SweetWalletDashboardStatus,
  W3iHedgeFundStatus,
} from './session-workspace/types';
import type {
  AntigravityCliStatus,
  GrokCliStatus,
  InstallingLocalModel,
  KimiCliStatus,
  LocalLlmProbeSummary,
  LocalLlmStatus,
  LocalModelInstallProgress,
  LocalProviderChoice,
  LocalRuntimeDiscovery,
  LocalRuntimeId,
  LocalRuntimeInstallProgress,
} from './local-llm/types';
import type {GitBranch, GitReviewFile, TurnBaseline,} from './git-review/types';
import {localRuntimeInstallUrl, waitMs,} from './local-llm/helpers';
import { GMAIL_AUTO_REPLY_APP_ID } from '@/lib/gmail-auto-reply/app-id';
import GmailThreadsGroup from './gmail-auto-reply/GmailThreadsGroup';
import {CHROME_DEVTOOLS_MCP_PRODUCT_ID, CORTEX_BUILDER_PRODUCT_ID, OPENBOT_PRODUCT_ID, TELEGRAM_AUTOREPLY_PRODUCT_ID, WHATSAPP_AUTOREPLY_PRODUCT_ID} from '@/lib/appstore';
import {normalizeChromeDevToolsTarget, type ChromeDevToolsTarget} from '@/lib/chrome-devtools-target';
import {
  AppWindow,
  Brain,
  CalendarClock,
  Flame,
  GitCompare,
  Hammer,
  Landmark,
  Menu,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SquareTerminal,
  Smartphone,
  Store,
  Sun,
  Target,
  X,
} from 'lucide-react';
import { usePlatformShortcut } from './usePlatformShortcut';
import ChatView, {type BrowserContextAttachment, type GoalLiveStatus, type SkillEntry, type Source} from './ChatView';
import {
  usageLimitStoppedStatus,
  usageLimitRuntimeStateUrl,
  useUsageLimitRuntimeWait,
} from './chat/useUsageLimitRuntimeWait';
import {type FixableErrorContext} from './FixableErrorBlock';
import FeatureErrorBlock from './error-recovery/FeatureErrorBlock';
import { normalizeFeatureIncident } from '@/lib/self-debug/features';
import { recoverSessionOpen } from './session-workspace/recoverSessionOpen';
import {normalizePermissionMode} from '@/lib/permission-mode';
import type {Settings as AppSettings} from '@/lib/settings';
import type {BrowserSnapshot} from './InternalBrowser';
import type { IosSimulatorBridge } from './ios-simulator/types';
import type { AndroidEmulatorBridge } from './android-emulator/types';
import { mobileEmulatorDraftOwner, mobileEmulatorSessionOwner } from '@/lib/mobile-emulator/owner';
import { useInstalledProductsSync } from './appstore/useInstalledProductsSync';
import { useWhopPurchaseRestore } from './appstore/useWhopPurchaseRestore';
import { isWhopLicenseRecoveryStartUrl } from './appstore/whopPurchaseRecoveryUrls';
import type {BuilderStatus} from './cortex-builder/types';
import type {EntityReference} from '@/lib/knowledge-graph/types';
import {useNativeViewOcclusionCount} from './NativeViewOcclusion';
import {normalizeFontScale} from './font-scale';
// REVERTED from dynamic (Unit 8): same git-review closure reason as above.
import WebConversationPopup from './WebConversationPopup';
import SideChatLauncher, {isSideChatKind, type SideChatKind} from './SideChatLauncher';
import type {WebConversationDetail, WebConversationSource, WebConversationSummary} from '@/lib/web-conversation-types';
import {SIDEBAR_CHAT_SOURCE, type UiConversationSource} from '@/lib/ui-conversation-sources';
import {assistantTurnModels} from '@/lib/turn-model';
import {type DesktopPetMainBridge, getDesktopPetMainBridge, type PetActivity,} from '@/lib/pets/types';
import {
  CODEX_EXTERNAL_TURN_ACTIVE_CODE,
  CODEX_THREAD_WRITER_CONFLICT_CODE,
  codexHarnessExternalTurnActiveMessage,
  isSendStoppedBeforeDelivery,
  isSessionBusyRejection,
  sessionHeldElsewhere,
  type SessionHeldKind,
} from '@/lib/codex-external-turn';
import {isCodexHarnessProvider} from '@/lib/codex-harness-provider';
import {conversationalAutomationSetupPrompt, providerSupports} from '@/lib/provider-capabilities';
import {voicePlayback} from '@/lib/voice/tts/web-speech';
import {isRealtimeTranscriptRefreshCurrent, preserveLatestNonVoiceTurnOrigin,} from '@/lib/voice/realtime-ui';
import type {RealtimeExecutorThreadStarted} from '@/lib/voice/codex-realtime-client';
import {
  DEFAULT_VOICE_FILTER_PRESET,
  DEFAULT_VOICE_MODE_PREFERENCE,
  isVoiceTurnOptions,
  normalizeVoiceFilterPreset,
  normalizeVoiceModePreference,
  normalizeVoiceNarrationVerbosity,
  type VoiceFilterPreset,
  type VoiceModePreference,
  type VoiceNarrationVerbosity,
  type VoiceTurnOptions,
} from '@/lib/voice/types';
import {LocalVoiceTurnPlayback} from '@/lib/voice/local-turn-playback';
import {AppProgramIndicator} from '@/components/app-program/AppProgramIndicator';
import VoiceModelGateHost from '@/components/voice-model-gate/VoiceModelGateHost';
import {voiceApprovalPrompt} from '@/lib/voice/approval';
import {isDivePlanEligible, resolveDiveBlock, type DiveBlockReason} from '@/lib/voice/dive-plan-gate';
import {installDiveDriverAndWait} from '@/lib/voice/dive-driver-install';
import {attentionPollDelay} from '@/lib/poll-attention';
import {resumePausedDeskDive} from '@/components/computer-backend/resumePausedDeskDive';
import {ComputerBackendPicker} from '@/components/computer-backend/ComputerBackendPicker';
import {useComputerBackend} from '@/components/computer-backend/useComputerBackend';
import {normalizeComputerBackend} from '@/lib/computer-backend';
import {
  applySessionStreamEvent,
  createInitialSessionStreamState,
  type SessionStreamState,
} from '@/lib/session-stream-reducer';

export type {
  ActiveLocalSession,
  ActionMacroPermissionPrompt,
  ActionMacroRecording,
  ActionMacroStep,
  ActionMacroSummary,
  AgentConfigSaveState,
  AiTraderStatus,
  AppStoreSubscription,
  BrowserPromptContext,
  CodexUploadedFile,
  CrmOauthCaptureCompletion,
  MetaModelApiStatus,
  MetaModelApiStatusPhase,
  OpenChat,
  OpenChatBase,
  OpenDraftChat,
  PostizCaptureCompletion,
  Provider,
  RequestedSideChatConversation,
  Tab,
  ToolingProvider,
  UnattendedProvider,
} from './session-workspace/types';
export type {
  AntigravityCliStatus,
  GrokCliStatus,
  InstallingLocalModel,
  KimiCliStatus,
  LocalLlmProbeSummary,
  LocalLlmStatus,
  LocalModelInstallProgress,
  LocalProviderChoice,
  LocalRuntimeDiscovery,
  LocalRuntimeId,
  LocalRuntimeInstallProgress,
} from './local-llm/types';
export type {
  GitBranch,
  GitReviewData,
  GitReviewFile,
  TurnBaseline,
} from './git-review/types';
export { DockerInstallButton, dockerIssue, type DockerIssue } from './session-workspace/DockerInstallButton';

export type { ContinuationProvider, ConversationImportOperation, ImportedConversationDraftSummary } from './session-workspace/conversationImport';
export {
  PROVIDERS,
  UNATTENDED_PROVIDERS,
  isProvider,
  providerLabel,
  providerControlLabel,
  providerMark,
} from './session-workspace/providerInfo';
const SIDE_CHAT_PREFERENCE_STORAGE_KEY = 'cortex.sideChatByProvider';
const DEFAULT_SIDE_CHAT_BY_PROVIDER: Record<Provider, SideChatKind> = {
  claude: 'claude',
  codex: 'chatgpt',
  meta: 'chatgpt',
  antigravity: 'gemini',
  grok: 'grok-web',
  // Local and Kimi had no provider-bound side chat before the selector.
  local: 'chatgpt',
  kimi: 'chatgpt',
};

// This is deliberately synchronous. React state disables the visible composer
// after a render, but Welcome/AskUserQuestion actions and multiple renderers can
// reach the sender before that commit. The domain sender must therefore own its
// own one-writer gate, and cleanup must prove the exact lease rather than only
// comparing a conversation key that a later operation may share.
export function createRendererMessageSendGate(): RendererMessageSendGate {
  let active: RendererMessageSendLease | null = null;
  return {
    tryAcquire(kind, startKey) {
      if (active) return null;
      active = { token: crypto.randomUUID(), kind, startKey };
      return active;
    },
    owns(lease) {
      return active === lease;
    },
    release(lease) {
      if (active !== lease) return false;
      active = null;
      return true;
    },
    detach() {
      const lease = active;
      active = null;
      return lease;
    },
  };
}

const DETACHED_TURN_ACCEPTED = Symbol('detached-turn-accepted');

/**
 * The route publishes a turn's id before its provider accepts it, so a
 * rejection (a busy writer, a login wall) can still follow the id. Anything
 * else the turn streams means the provider took it.
 */
function marksTurnAccepted(msg: any): boolean {
  return msg?.type !== 'turn'
    && msg?.type !== 'error'
    && msg?.type !== 'auth_required'
    && !isSessionHandoffEvent(msg)
    && !isComposerOpenFilesEvent(msg)
    && !isSessionRenameRequestEvent(msg)
    && !isSessionRenameAppliedEvent(msg)
    && !isSessionRenameFailedEvent(msg);
}

/**
 * Delivers a send whose conversation the user left while it was being
 * prepared. A local CLI turn belongs to the server once its provider accepts
 * it, so the stream is closed there, as a switch mid-stream does; the session's
 * own reader shows the turn when it is reopened. Web sends are read to the end.
 */
async function deliverDetachedSend(
  sendUrl: string,
  init: { headers: Record<string, string>; body: string },
  closeAfterTurn: boolean,
): Promise<void> {
  const controller = new AbortController();
  const res = await apiClient.fetch(sendUrl, { method: 'POST', ...init, signal: controller.signal });
  try {
    await readNdjson(res, (msg) => {
      if (msg?.type === 'error' || msg?.type === 'auth_required') {
        throw Object.assign(new Error(msg.error || 'Send failed'), {
          code: typeof msg.code === 'string' ? msg.code : undefined,
        });
      }
      if (closeAfterTurn && marksTurnAccepted(msg)) throw DETACHED_TURN_ACCEPTED;
    });
  } catch (error) {
    if (error !== DETACHED_TURN_ACCEPTED) throw error;
    controller.abort();
  }
}

declare global {
  interface Window {
    claudeSessions?: {
      windowChrome?: 'integrated-macos' | 'native';
      chatLock?: ChatLockBridge;
      clipboard?: {
        readText?: () => Promise<string>;
        writeText?: (text: string) => Promise<unknown>;
      };
      automations?: {
        list?: (filter?: { provider?: Provider; sessionId?: string }) => Promise<NativeAutomationTask[]>;
        create?: (input: {
          title: string;
          prompt: string;
          schedule: string;
          provider: Provider;
          slug: string;
          sessionId: string;
        }) => Promise<NativeAutomationTask>;
        update?: (input: {
          id: string;
          isEnabled?: boolean;
          schedule?: string;
          title?: string;
          prompt?: string;
        }) => Promise<NativeAutomationTask>;
        remove?: (id: string) => Promise<{ ok: boolean }>;
        onChanged?: (callback: () => void) => () => void;
      };
      pet?: DesktopPetMainBridge;
      pickDirectory?: (intent?: 'create') => Promise<string | null>;
      onSessionAction?: (callback: (action: 'new-session' | 'new-folder') => void) => () => void;
      onShowSettings?: (callback: () => void) => () => void;
      onShowKeyboardShortcuts?: (callback: (request: { chatHud: boolean }) => void) => () => void;
      setSessionWorkbenchFocused?: (ownerKey: string, focused: boolean) => void;
      setSessionWorkbenchCurrent?: (ownerKey: string) => void;
      onSessionWorkbenchShortcut?: (callback: (shortcut:
        | { action: 'activate'; index: number }
        | { action: 'close'; workspaceOwner: string }
      ) => void) => () => void;
      openFilesAndFoldersSettings?: (pane?: 'files-and-folders' | 'full-disk-access') => Promise<boolean>;
      openExternal?: (url: string) => Promise<unknown>;
      focusMainWindow?: () => Promise<boolean>;
      showItemInFolder?: (path: string) => Promise<unknown>;
      openLogFile?: (productId: string) => Promise<boolean>;
      openXcodeInAppStore?: () => Promise<boolean>;
      openHtmlPreview?: (path: string) => Promise<unknown>;
      debugHtmlPreview?: (path: string) => Promise<unknown>;
      htmlPreviewStatus?: (path: string) => Promise<{ open: boolean }>;
      closeHtmlPreview?: (path: string) => Promise<{ open: false; closed: boolean }>;
      debugBuilderDevApp?: (url: string) => Promise<unknown>;
      detectArchmap?: (cwd: string) => Promise<{ available: boolean; path?: string }>;
      openInObsidian?: (path: string) => Promise<boolean>;
      obsidian?: {
        status?: () => Promise<{ installed: boolean; platform: string; supported: boolean }>;
        install?: () => Promise<{
          installed: boolean;
          version?: string;
          error?: string;
          busy?: boolean;
          unsupported?: boolean;
          alreadyInstalled?: boolean;
        }>;
        onInstallProgress?: (
          callback: (payload: {
            phase: string;
            received?: number;
            total?: number;
            percent?: number | null;
            version?: string;
            message?: string;
          }) => void,
        ) => () => void;
      };
      callAssistant?: {
        open(): Promise<void>;
        /**
         * Relaunch Cortex so a fresh install's call gates are read and the
         * native call host is minted. Refused in development, where the
         * launcher — not Electron — owns the loopback pair.
         */
        restart?: () => Promise<{ ok: boolean; reason?: 'forbidden' | 'dev_launcher' | 'windows_packaged' }>;
      };
      ensureMicrophone?: () => Promise<'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'>;
      showActionMacroPermission?: (kind: 'accessibility' | 'inputMonitoring') => Promise<'opened' | 'cancelled' | 'unsupported'>;
      showOpenDirectoryDialog?: () => Promise<string | null>;
      showOpenFileDialog?: (options?: {
        title?: string;
        filters?: Array<{ name: string; extensions: string[] }>;
      }) => Promise<string | null>;
      internalBrowser?: {
        onReveal?: (callback: () => void) => () => void;
        setBounds?: (
          bounds: { x: number; y: number; width: number; height: number; visible: boolean },
          workspaceOwner?: string,
        ) => Promise<unknown>;
        setMode?: (mode: { mode: 'inspect' | 'click'; addToContext: boolean }) => Promise<unknown>;
        listExtensions?: () => Promise<Array<BrowserExtensionRecord>>;
        installExtension?: (sourcePath: string) => Promise<Array<BrowserExtensionRecord>>;
        installExtensionFromUnpacked?: (sourcePath: string) => Promise<Array<BrowserExtensionRecord>>;
        importExtensionFromZip?: (zipPath: string) => Promise<Array<BrowserExtensionRecord>>;
        importExtensionFromCrx?: (crxPath: string) => Promise<Array<BrowserExtensionRecord>>;
        importExtensionFromChromeWebStore?: (input: string) => Promise<Array<BrowserExtensionRecord>>;
        removeExtension?: (id: string) => Promise<Array<BrowserExtensionRecord>>;
        toggleExtension?: (id: string, enabled: boolean) => Promise<Array<BrowserExtensionRecord>>;
        reloadExtension?: (id: string) => Promise<Array<BrowserExtensionRecord>>;
        getExtensionRuntime?: () => Promise<BrowserExtensionRuntimeInfo[]>;
        onExtensionRuntimeChanged?: (callback: (runtime: BrowserExtensionRuntimeInfo[]) => void) => () => void;
        onOpened?: (callback: (payload: { url?: string; title?: string; activePageId?: string; loading?: boolean }) => void) => () => void;
        triggerExtensionAction?: (extensionId: string) => Promise<unknown>;
        openExtensionPopup?: (popupUrl: string, iconRect?: { x: number; y: number; width: number; height: number }) => Promise<unknown>;
        openExtensionOptions?: (optionsUrl: string, openInTab?: boolean) => Promise<unknown>;
        showExtensionIconMenu?: (extensionId: string, position: { x: number; y: number }) => Promise<unknown>;
        showAddressBarContextMenu?: () => Promise<{ ok: boolean }>;
        showPageTabMenu?: (labels: { openWindow: string; close: string }) => Promise<{ choice: 'open-window' | 'close' | null }>;
        onPostizCaptureCompleted?: (callback: (payload: {
          provider?: unknown;
          values?: unknown;
        }) => void) => () => void;
        onVoiceApiKeyCreated?: (callback: (payload: {
          provider?: unknown;
          key?: unknown;
        }) => void) => () => void;
        onGithubPatCreated?: (callback: (payload: {
          token?: unknown;
        }) => void) => () => void;
        onWebSessionRestored?: (callback: (payload: {
          source?: unknown;
        }) => void) => () => void;
      };
      iosSimulator?: IosSimulatorBridge;
      androidEmulator?: AndroidEmulatorBridge;
      aiTrader?: {
        lifecycle?: (operation: 'install' | 'update' | 'repair' | 'uninstall') => Promise<AiTraderStatus>;
        status?: () => Promise<AiTraderStatus>;
        install?: () => Promise<AiTraderStatus>;
        open?: () => Promise<AiTraderStatus>;
        openMonitor?: () => Promise<AiTraderStatus>;
        uninstall?: () => Promise<AiTraderStatus>;
      };
      w3iHedgeFund?: {
        status?: () => Promise<W3iHedgeFundStatus>;
        install?: () => Promise<W3iHedgeFundStatus>;
        open?: () => Promise<W3iHedgeFundStatus>;
        uninstall?: () => Promise<W3iHedgeFundStatus>;
      };
      sweetWalletDashboard?: {
        status?: () => Promise<SweetWalletDashboardStatus>;
        open?: () => Promise<SweetWalletDashboardStatus>;
        reset?: () => Promise<SweetWalletDashboardStatus>;
      };
      accountant?: {
        status?: () => Promise<{ available: boolean; open: boolean; surface: string }>;
        open?: (accountId?: string) => Promise<{ available: boolean; open: boolean; surface: string }>;
        onGoogleConsent?: (callback: (url: string) => void) => () => void;
        onOpenSession?: (callback: (identity: unknown) => void) => () => void;
      };
      chatHud?: {
        status?: () => Promise<{ available: boolean; open: boolean; target: { provider: Provider; slug: string; sessionId: string } | { provider: Provider; draft: true } | null }>;
        open?: (identity: { provider: Provider; slug: string; sessionId: string } | { provider: Provider; draft: true }) => Promise<{ available: boolean; open: boolean; target: unknown }>;
        close?: () => Promise<{ available: boolean; open: boolean; target: unknown }>;
        onChanged?: (callback: (status: { available: boolean; open: boolean; target: unknown }) => void) => () => void;
        onRequestOpen?: (callback: () => void) => () => void;
      };
      chatPopup?: {
        open?: (target: { provider: Provider; slug: string; sessionId: string }) => Promise<{ open: true; target: { provider: Provider; slug: string; sessionId: string } }>;
      };
      sidebarAgent?: {
        onRequest: (callback: (request: { id: string; expiresAt: number; command: Record<string, unknown> }) => void) => () => void;
        respond: (id: string, result: Record<string, unknown>) => void;
      };
      sessionOpen?: {
        takeDraft?: () => Promise<{ provider: Provider; draft: true; cwd?: string; sidebarFolderId?: string } | null>;
        onDraft?: (callback: () => void) => () => void;
      };
      keepAwake?: {
        status?: () => Promise<{ enabled: boolean; active: boolean }>;
        set?: (value: { enabled: boolean }) => Promise<{ enabled: boolean; active: boolean }>;
      };
      taskNotifications?: {
        ownDraft?: (value: { draftId: string; key: string }) => Promise<boolean>;
        onFocusAttention?: (callback: (kind: string) => void) => () => void;
        onOpenSession?: (callback: (identity: unknown) => void) => () => void;
        status?: () => Promise<unknown>;
        requestPermission?: () => Promise<unknown>;
        notNow?: () => Promise<unknown>;
        openSettings?: () => Promise<boolean>;
        getPreferences?: () => Promise<unknown>;
        setPreferences?: (value: unknown) => Promise<unknown>;
        chooseSound?: () => Promise<{ canceled: boolean; preferences?: unknown }>;
        removeCustomSound?: () => Promise<unknown>;
        onPreferencesChanged?: (callback: (preferences: unknown) => void) => () => void;
        activate?: (value: unknown) => Promise<void>;
        allowOnce?: (value: unknown) => Promise<boolean>;
        recordFocusedAttention?: (value: unknown) => Promise<boolean>;
        onInAppNotification?: (callback: (notification: unknown) => void) => () => void;
        onSessionActivity?: (callback: (activity: unknown) => void) => () => void;
        onPlaySound?: (callback: (sound: unknown) => void) => () => void;
        onPermissionChanged?: (callback: (status: unknown) => void) => () => void;
      };
      crucix?: {
        status?: () => Promise<{ available: boolean; open: boolean; surface: string; url: string | null }>;
        open?: () => Promise<{ available: boolean; open: boolean; surface: string; url: string | null }>;
      };
      openbot?: {
        status?: () => Promise<{ available: boolean; open: boolean; surface: string }>;
        open?: (options?: { surface?: 'dashboard' }) => Promise<{ available: boolean; open: boolean; surface: string }>;
        onAsk?: (callback: (payload: { botId: string; cwd: string }) => void) => () => void;
      };
      appstore?: {
        openSurface?: (input: { appId: string; surface: 'window' | 'settings' }) => Promise<{ open: boolean }>;
        openFilePreview?: (path: string) => Promise<{ open: boolean }>;
      };
      crm?: {
        status?: () => Promise<{
          available: boolean;
          supported: boolean;
          open: boolean;
          surface: 'dedicated-comp-crm-window';
          runtimeState: 'stopped' | 'starting' | 'running' | 'error';
          errorCode: string | null;
        }>;
        open?: () => Promise<{
          available: boolean;
          supported: boolean;
          open: boolean;
          surface: 'dedicated-comp-crm-window';
          runtimeState: 'stopped' | 'starting' | 'running' | 'error';
          errorCode: string | null;
        }>;
        startOauthSetup?: (input: {
          provider: 'google' | 'microsoft';
          mode: 'auto-create' | 'capture-existing';
          apiPort: number;
          confirmed: boolean;
        }) => Promise<{
          ok: boolean;
          status: string;
          provider: 'google' | 'microsoft';
          mode: 'auto-create' | 'capture-existing';
          callbackUrl: string;
          expiresAt: number;
        }>;
        onOauthSetupCompleted?: (callback: (payload: {
          provider?: unknown;
          values?: unknown;
        }) => void) => () => void;
        onWindowError?: (callback: (payload: {
          code?: unknown;
          message?: unknown;
        }) => void) => () => void;
      };
      capforge?: {
        /** Fixed, no-input host calls. Renderer code never supplies runtime authority. */
        status?: () => Promise<unknown>;
        open?: () => Promise<unknown>;
      };
      view?: {
        onToggle?: (callback: (key: ViewToggleKey) => void) => () => void;
        setState?: (state: Record<ViewToggleKey, boolean>) => void;
        setDiveAvailable?: (available: boolean) => void;
      };
    };
  }
}

const BROWSER_DOCK_WIDTH_STORAGE_KEY = 'cortex.browser-dock-width';
const BROWSER_DOCK_DEFAULT_WIDTH = 560;
const BROWSER_DOCK_MIN_WIDTH = 280;
const SIDEBAR_WIDTH_STORAGE_KEY = 'cortex.sidebar-width';
const SIDEBAR_OPEN_STORAGE_KEY = 'cortex.view.sidebar-open';
const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_RESIZER_WIDTH = 8;
// Allow the webview to take most of the window; the real limit is the chat min width below.
const BROWSER_DOCK_MAX_WIDTH = 1800;
// Keep the drag limit aligned with #main's CSS minimum so the requested dock
// width always fits beside an open chat instead of being flex-shrunk away.
const WORKSPACE_MAIN_MIN_WIDTH = 360;
const WORKSPACE_BROWSER_RESIZER_WIDTH = 8;
const TERMINAL_HEIGHT_STORAGE_KEY = 'cortex.terminal-height';
const LOCAL_RUNTIME_INSTALL_POLL_INTERVAL_MS = 1_000;
const LOCAL_RUNTIME_INSTALL_POLL_DURATION_MS = 5 * 60_000;
const LOCAL_RUNTIME_POST_INSTALL_START_RETRY_MS = 20_000;
const CODEX_TRANSCRIPT_POLL_MS = 1_000;
const TERMINAL_DEFAULT_HEIGHT = 280;
// Persisted on/off state for the View-menu panel toggles. Workspace panels
// (terminal/browser/simulator/changes) default closed; sidebar sections default shown.
const VIEW_TOGGLE_STORAGE_KEYS: Record<ViewToggleKey, string> = {
  terminal: 'cortex.view.terminal-open',
  browser: 'cortex.view.browser-open',
  simulator: 'cortex.view.ios-simulator-open',
  changes: 'cortex.view.changes-open',
  whatsapp: 'cortex.view.whatsapp-visible',
  telegram: 'cortex.view.telegram-visible',
  remoteResume: 'cortex.view.remote-resume-visible',
};
const TERMINAL_MIN_HEIGHT = 120;
// Keep enough chat canvas for the composer and a usable provider side chat
// while the terminal is maximized. Smaller windows still honor terminal min.
const TERMINAL_WORKSPACE_MIN_HEIGHT = 360;
const CHANGE_REVIEW_WORKSPACE_ALLOWANCE = 340;

// Hard-stops a local CLI turn by the turnId its route published.
function postTurnInterrupt(control: ActiveStreamControl) {
  apiClient.fetch(control.interruptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turnId: control.turnId }),
  }).catch(() => { });
}

function initialAgentModels(settings: AppSettings): Record<Provider, string> {
  return PROVIDERS.reduce((models, provider) => {
    models[provider] = normalizeAgentModel(
      provider,
      settings.agentModelByProvider[provider],
      FALLBACK_AGENT_MODEL_OPTIONS[provider],
    );
    return models;
  }, {} as Record<Provider, string>);
}

function initialAgentReasoning(settings: AppSettings): Record<Provider, ReasoningLevel> {
  const models = initialAgentModels(settings);
  return PROVIDERS.reduce((reasoning, provider) => {
    reasoning[provider] = normalizeReasoning(
      provider,
      models[provider],
      settings.agentReasoningByProvider[provider],
      FALLBACK_AGENT_MODEL_OPTIONS[provider],
    );
    return reasoning;
  }, {} as Record<Provider, ReasoningLevel>);
}

function initialAgentFastModes(settings: AppSettings): Record<Provider, boolean> {
  return PROVIDERS.reduce((fastModes, provider) => {
    fastModes[provider] = (provider === 'claude' || provider === 'codex')
      && settings.agentFastModeByProvider?.[provider] === true;
    return fastModes;
  }, {} as Record<Provider, boolean>);
}

function preserveAssistantMetadata(
  incoming: ChatMessage[] | null,
  previous: ChatMessage[] | null,
): ChatMessage[] | null {
  if (!incoming) return incoming;
  const withSubmittedImages = retainLatestSubmittedImages(previous, incoming);
  const next = preserveLatestNonVoiceTurnOrigin(
    preserveLatestTurnModel(withSubmittedImages, previous),
    previous,
  );
  return preserveTurnChangeSummaries(next, previous);
}

// Provider transcripts are authoritative, but a just-finished readback can
// briefly contain the reply before its model metadata is flushed. Preserve the
// live terminal model only when both snapshots end in the same user turn and
// the incoming transcript has no model of its own; never overwrite provider
// metadata once it appears.
function preserveLatestTurnModel(
  incoming: ChatMessage[],
  previous: ChatMessage[] | null,
): ChatMessage[] {
  if (!previous?.length) return incoming.slice();
  const incomingUserIndex = incoming.findLastIndex((message) => message.role === 'user');
  const previousUserIndex = previous.findLastIndex((message) => message.role === 'user');
  if (incomingUserIndex < 0 || previousUserIndex < 0) return incoming.slice();
  if (incoming[incomingUserIndex].text !== previous[previousUserIndex].text) return incoming.slice();

  const incomingTurn = incoming.slice(incomingUserIndex + 1);
  if (assistantTurnModels(incomingTurn).length) return incoming.slice();
  const previousModels = assistantTurnModels(previous.slice(previousUserIndex + 1));
  const model = previousModels[previousModels.length - 1];
  if (!model) return incoming.slice();

  const next = incoming.slice();
  for (let index = next.length - 1; index > incomingUserIndex; index -= 1) {
    if (next[index].role !== 'assistant') continue;
    next[index] = { ...next[index], model };
    break;
  }
  return next;
}

function markChangeSummaryUndone(messages: ChatMessage[] | null, baselineId: string): ChatMessage[] | null {
  if (!messages) return messages;
  let changed = false;
  const next = messages.map((message) => {
    if (message.changeSummary?.baselineId !== baselineId) return message;
    changed = true;
    return {
      ...message,
      changeSummary: {
        ...message.changeSummary,
        undone: true,
      },
    };
  });
  return changed ? next : messages;
}

function findChangeSummary(messages: ChatMessage[] | null, baselineId: string): MessageChangeSummary | null {
  return messages?.find((message) => message.changeSummary?.baselineId === baselineId)?.changeSummary || null;
}

function actionMacroRecordingContextMemory(recording: ActionMacroRecording): string {
  const steps = Array.isArray(recording.steps) ? recording.steps : [];
  const previewLimit = 120;
  const previewSteps = steps.slice(0, previewLimit);
  const metadata = [
    `Name: ${recording.name}`,
    `Steps: ${steps.length}`,
    recording.createdAt ? `Created: ${recording.createdAt}` : '',
    typeof recording.durationMs === 'number' ? `Duration: ${formatDuration(recording.durationMs)}` : '',
    recording.platform ? `Platform: ${recording.platform}` : '',
    recording.stopReason ? `Stop reason: ${recording.stopReason}` : '',
  ].filter(Boolean);

  return [
    'Cortex desktop action macro attachment:',
    ...metadata,
    'This is a computer-control desktop macro, not an internal-browser action recording.',
    `Replay it with the computer-control MCP replay_recording tool using the exact name "${recording.name}".`,
    steps.length > previewLimit
      ? `Step preview below is truncated to the first ${previewLimit} of ${steps.length} steps. Use get_recording for the complete JSON before adapting individual steps.`
      : 'Step list below is complete.',
    JSON.stringify(previewSteps, null, 2),
  ].join('\n');
}

function computerMacroAttachmentFromRecording(recording: ActionMacroRecording): ComputerMacroContextAttachment {
  const steps = Array.isArray(recording.steps) ? recording.steps : [];
  const toolNames = Array.from(new Set(steps.map((step) => step.tool).filter((tool): tool is string => typeof tool === 'string')));
  const detailParts = [
    `${steps.length} step${steps.length === 1 ? '' : 's'}`,
    typeof recording.durationMs === 'number' ? formatDuration(recording.durationMs) : '',
    toolNames.slice(0, 3).join(', '),
  ].filter(Boolean);
  return {
    count: 1,
    name: recording.name,
    label: recording.name,
    detail: detailParts.join(' - '),
    promptMemory: actionMacroRecordingContextMemory(recording),
  };
}

function mergeHiddenMemory(...parts: Array<string | undefined | null>): string | undefined {
  const merged = parts.map((part) => part?.trim()).filter(Boolean).join('\n\n');
  return merged || undefined;
}

function formatDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function formatMacroDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function actionMacroStepLabel(step: ActionMacroStep, index: number): string {
  const tool = typeof step.tool === 'string' && step.tool ? step.tool : 'step';
  const delay = typeof step.delayMs === 'number' && step.delayMs > 0 ? `+${Math.round(step.delayMs)}ms ` : '';
  return `${index + 1}. ${delay}${tool}${formatMacroArgs(step.args)}`;
}

function formatMacroArgs(args: Record<string, unknown> | undefined): string {
  if (!args || typeof args !== 'object') return '';
  let text = '';
  try {
    text = JSON.stringify(args);
  } catch {
    text = String(args);
  }
  if (!text || text === '{}') return '';
  return ` ${text.length > 140 ? text.slice(0, 137) + '...' : text}`;
}


export function promptDisplayTitle(prompt: string): string {
  const cleanPrompt = stripBrowserMemory(prompt);
  const visible = cleanPrompt
    .split('\n\nCortex runtime memory:')[0]
    .split('\n\nCortex internal browser context:')[0]
    .split('\n\nBrowser selection context:')[0] || cleanPrompt;
  return visible.length > 60 ? visible.slice(0, 60) + '…' : visible;
}

export async function uploadCodexPopupFiles(files: File[]): Promise<CodexUploadedFile[]> {
  if (!files.length) return [];
  const form = new FormData();
  files.forEach((file) => form.append('files', file, file.name));
  const response = await apiClient.fetch('/api/codex/upload', { method: 'POST', body: form });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) throw new Error(payload.error || 'Upload failed');
  return payload.files as CodexUploadedFile[];
}

export async function uploadClaudePopupFiles(files: File[]): Promise<string[]> {
  if (!files.length) return [];
  const form = new FormData();
  files.forEach((file) => form.append('files', file, file.name));
  const response = await apiClient.fetch('/api/claude/upload', { method: 'POST', body: form });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) throw new Error(payload.error || 'Upload failed');
  return (payload.files as { uuid: string }[]).map((file) => file.uuid);
}

function clipped(value: string, max = 90): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function browserAttachmentFromSnapshot(snapshot: BrowserSnapshot): BrowserContextAttachment | null {
  const latest = snapshot.contextItems[0];
  if (!latest) return null;

  if (latest.kind === 'action-recording') {
    return {
      count: snapshot.contextItems.length,
      label: `Action recording: ${latest.actionCount} actions`,
      detail: latest.summary || latest.end?.url || latest.start?.url || 'Browser actions recorded',
    };
  }

  const visibleText =
    latest.text ||
    latest.attributes['aria-label'] ||
    latest.attributes.name ||
    latest.attributes.placeholder ||
    latest.selector;

  return {
    count: snapshot.contextItems.length,
    label: `${latest.tagName}${visibleText ? `: ${clipped(visibleText)}` : ''}`,
    detail: latest.selector,
  };
}

function agentTurnPayload(
  provider: Provider,
  models: Record<Provider, string>,
  reasoning: Record<Provider, ReasoningLevel>,
  optionsByProvider: Record<Provider, AgentModelOption[]>,
): { model: string; reasoning?: ReasoningLevel } {
  const options = optionsByProvider[provider];
  const model = normalizeAgentModel(provider, models[provider], options);
  if (provider === 'antigravity' || provider === 'kimi') return { model };
  return { model, reasoning: normalizeReasoning(provider, model, reasoning[provider], options) };
}

function sanitizeAgentModelOptions(provider: Provider, value: unknown): AgentModelOption[] {
  if (!Array.isArray(value)) return FALLBACK_AGENT_MODEL_OPTIONS[provider];
  const fallback = fallbackModelOption(provider);
  const options = value
    .filter((option): option is Record<string, unknown> => !!option && typeof option === 'object')
    .map((option) => {
      const levels = Array.isArray(option.reasoningLevels)
        ? option.reasoningLevels.filter(isReasoningLevel)
        : [];
      if (typeof option.value !== 'string' || !option.value) return null;
      if (typeof option.label !== 'string' || !option.label) return null;
      const normalized: AgentModelOption = {
        value: option.value,
        label: option.label,
        contextWindow: typeof option.contextWindow === 'number' && option.contextWindow > 0
          ? option.contextWindow
          : fallback.contextWindow,
        reasoningLevels: levels,
        defaultReasoning: isReasoningLevel(option.defaultReasoning)
          ? option.defaultReasoning
          : fallback.defaultReasoning,
        disabled: option.disabled === true,
        upgradeUrl: option.disabled === true && isClaudeUpgradeUrl(option.upgradeUrl) ? option.upgradeUrl : undefined,
        description: typeof option.description === 'string' ? option.description : undefined,
      };
      const fastMode = sanitizeProviderFastModeCapability(provider, option.fastMode);
      if (fastMode) normalized.fastMode = fastMode;
      return normalized;
    })
    .filter((option): option is AgentModelOption => !!option)
    // Plan-locked options stay listed so the picker can offer the upgrade link.
    .filter((option) => !option.disabled || !!option.upgradeUrl);
  return options.length ? options : FALLBACK_AGENT_MODEL_OPTIONS[provider];
}

function isClaudeUpgradeUrl(value: unknown): value is string {
  return value === CLAUDE_UPGRADE_URL;
}

function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh' || value === 'max';
}



function removeUnconfirmedBrowserOptimism(
  messages: ChatMessage[] | null,
  recovery: BrowserWebSendRecovery,
): ChatMessage[] | null {
  if (!messages?.length) return messages;
  let userCount = 0;
  let optimisticIndex = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    if (userCount >= recovery.priorUserCount && message.text.trim() === recovery.message.trim()) {
      optimisticIndex = index;
      break;
    }
    userCount += 1;
  }
  if (optimisticIndex < 0) return messages;
  const laterUserExists = messages.slice(optimisticIndex + 1).some((message) => message.role === 'user');
  return laterUserExists
    ? messages.filter((_, index) => index !== optimisticIndex)
    : messages.slice(0, optimisticIndex);
}

function workerPageLegacyProjection(data: unknown): { messages: ChatMessage[]; pagination: Record<string, number | null>; workerCursor: string | null } | null {
  const payload = data as Partial<SessionTranscriptPageClientPayload> | null;
  if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.items)
    || !Array.isArray(payload.fragments) || !Array.isArray(payload.operations)
    || !payload.pagination || typeof payload.pagination !== 'object') return null;
  try {
    const projection = latestSessionTranscriptPageLegacyProjection(payload as SessionTranscriptPageClientPayload);
    return projection ? {
      messages: [...projection.messages],
      pagination: { ...projection.pagination },
      workerCursor: typeof payload.pagination.nextCursor === 'string' ? payload.pagination.nextCursor : null,
    } : null;
  } catch {
    return null;
  }
}

function sessionContextUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl, 'http://cortex.local');
    if (!/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname)) return null;
    url.pathname = `${url.pathname}/context`;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

function sessionPagePayload(data: any): SessionPagePayload | null {
  const page = data?.pagination;
  if (!page || typeof page !== 'object') return null;
  if (
    !Number.isSafeInteger(page.pageStart) ||
    !Number.isSafeInteger(page.pageEnd) ||
    !Number.isSafeInteger(page.totalMessages) ||
    page.pageStart < 0 ||
    page.pageEnd < page.pageStart ||
    page.totalMessages < page.pageEnd
  ) return null;
  return {
    pageStart: page.pageStart,
    pageEnd: page.pageEnd,
    totalMessages: page.totalMessages,
    nextBefore: Number.isSafeInteger(page.nextBefore) && page.nextBefore >= 0 ? page.nextBefore : null,
    estimatedContextTokens: Number.isFinite(page.estimatedContextTokens)
      ? Math.max(0, page.estimatedContextTokens)
      : 0,
  };
}

function mergeConversationRefresh(current: ChatState, data: any, baseUrl: string): ChatState {
  const hasIncoming = Array.isArray(data?.messages);
  const incoming: ChatMessage[] = hasIncoming ? data.messages : [];
  const page = sessionPagePayload(data);
  if (!page) {
    return {
      ...current,
      title: data?.title || current.title,
      messages: preserveAssistantMetadata(hasIncoming ? incoming : current.messages, current.messages),
      providerTurnActive: data?.activeTurn === true,
    };
  }

  const previousPage = current.page?.baseUrl === baseUrl ? current.page : null;
  const previousMessages = current.messages || [];
  const expectedPreviousLength = previousPage
    ? previousPage.totalMessages - previousPage.pageStart
    : 0;
  const hasOptimisticTail = !!previousPage && previousMessages.length > expectedPreviousLength;
  if (previousPage && page.totalMessages <= previousPage.totalMessages && hasOptimisticTail) {
    return {
      ...current,
      title: data?.title || current.title,
      providerTurnActive: data?.activeTurn === true,
    };
  }

  let messages = incoming;
  if (previousPage && page.totalMessages >= previousPage.totalMessages) {
    const prefixLength = page.pageStart - previousPage.pageStart;
    if (prefixLength >= 0 && prefixLength <= previousMessages.length) {
      messages = [...previousMessages.slice(0, prefixLength), ...incoming];
    }
  }

  return {
    ...current,
    title: data?.title || current.title,
    messages: preserveAssistantMetadata(messages, current.messages),
    providerTurnActive: data?.activeTurn === true,
    page: {
      baseUrl,
      pageStart: previousPage && messages !== incoming ? previousPage.pageStart : page.pageStart,
      totalMessages: page.totalMessages,
      estimatedContextTokens: page.estimatedContextTokens,
      loadingEarlier: false,
    },
  };
}

const INITIAL_CHAT: ChatState = {
  title: 'Select a session',
  meta: '',
  source: 'local',
  messages: null,
  loading: false,
  error: null,
  providerTurnActive: false,
};

export { readNdjson } from './session-workspace/createSessionStream';
export { isCodexCliLoginRequired, isClaudeDesktopRequiredCode } from './provider-onboarding/cliErrorPredicates';

// Appends a new trailing assistant bubble or grows the existing one — used by
// the web-chat popups' reveal animation to write a streamed/revealed reply
// into the last row of a transcript.
export function appendOrUpdateAssistant(messages: ChatMessage[], text: string): ChatMessage[] {
  const last = messages[messages.length - 1];
  return last?.role === 'assistant'
    ? [...messages.slice(0, -1), { ...last, text }]
    : [...messages, { role: 'assistant', text, timestamp: new Date().toISOString() }];
}









function isVoiceEligibleApproval(approval: PendingApproval): approval is VoiceEligibleApproval {
  return approval.kind !== 'question';
}

const alertComputerBackendError = (message: string) => window.alert(message);

export default function SessionsApp({ initialSettings }: { initialSettings: AppSettings }) {
  const ui = useTranslations('interfaceLabels');
  const t_sidebar = useTranslations('sidebar');
  const t_workspace = useTranslations('sessionWorkspace');
  const t_header = useTranslations('header');
  const t_session = useTranslations('session');
  const t_disk = useTranslations('diskWarning');
  const t_turnLimit = useTranslations('turnLimit');
  const t_chat = useTranslations('chat');

  const [requestedTab, setTab] = useState<Tab>('local');
  const [taskNotificationRevealRequest, setTaskNotificationRevealRequest] = useState<TaskNotificationSidebarRevealRequest | null>(null);
  // Side chats are selected independently of the active local provider. The
  // choice is persisted per provider, while the open/closed state remains
  // transient UI state inside the chat stage.
  const [sideChatOpen, setSideChatOpen] = useState(false);
  const [sideChatByProvider, setSideChatByProvider] = useState<Partial<Record<Provider, SideChatKind>>>({});
  const [sideChatConversationRequests, setSideChatConversationRequests] = useState<Partial<Record<UiConversationSource, RequestedSideChatConversation>>>({});
  const sideChatConversationRequestNonceRef = useRef(0);
  const [nativeAutomationsAvailable, setNativeAutomationsAvailable] = useState(false);
  const [scheduledTasksOpen, setScheduledTasksOpen] = useState(false);
  const [recentsActionSlot, setRecentsActionSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setNativeAutomationsAvailable(!!window.claudeSessions?.automations?.list);
  }, []);
  // Provider-associated web chats live in floating popups inside the chat
  // stage. Keeping one open flag per source preserves each provider's choice
  // across ordinary main-chat navigation without conflating web and CLI auth.
  const [chatgptPopupOpen, setChatgptPopupOpen] = useState(false);
  const [claudePopupOpen, setClaudePopupOpen] = useState(false);
  const [geminiPopupOpen, setGeminiPopupOpen] = useState(false);
  const [grokWebPopupOpen, setGrokWebPopupOpen] = useState(false);
  const [appStoreOpen, setAppStoreOpen] = useState(false);
  const [appStoreCheckoutCompletion, setAppStoreCheckoutCompletion] = useState(0);
  const [postizCaptureCompletion, setPostizCaptureCompletion] = useState<PostizCaptureCompletion | null>(null);
  const [crmOauthCaptureCompletion, setCrmOauthCaptureCompletion] = useState<CrmOauthCaptureCompletion | null>(null);
  const [crmDesktopError, setCrmDesktopError] = useState<string | null>(null);
  const appStoreCheckoutPendingRef = useRef(false);
  const [provider, setProvider] = useState<Provider>(
    isProvider(initialSettings.defaultProvider) ? initialSettings.defaultProvider : 'claude',
  );
  const sidebarSource = SIDEBAR_CHAT_SOURCE[provider];
  const tab = requestedTab === 'chat' && !sidebarSource ? 'local' : requestedTab;
  const callbot = useCallbotSessions(tab === 'callbot');
  const [conversationView, setConversationView] = useState(() => initialConversationView(INITIAL_CHAT));
  const activeViewOwner = conversationView.owner;
  const activeKey = activeViewOwner.key;
  const chat = conversationView.value;
  const activeViewOwnerRef = useRef<ConversationViewOwner>(activeViewOwner);
  const activeKeyRef = useRef(activeKey);
  useEffect(() => {
    activeViewOwnerRef.current = activeViewOwner;
    activeKeyRef.current = activeKey;
  }, [activeKey, activeViewOwner]);
  const previousActiveTailKeyRef = useRef<string | null>(activeKey);
  useEffect(() => {
    const previous = previousActiveTailKeyRef.current;
    if (previous && previous !== activeKey) clearLiveTurnTail(previous);
    previousActiveTailKeyRef.current = activeKey;
  }, [activeKey]);
  // The canonical key the open conversation is being adopted into. A draft or
  // pending session only learns its real key when its first turn finishes, and
  // that key swap must not read as navigation in the composer — otherwise a
  // message typed while the turn was still running is wiped. Set it right
  // before the swap; any later navigation to a different key clears it.
  const [composerAdoptionKey, setComposerAdoptionKey] = useState<string | null>(null);
  const composerAdoptionKeyRef = useRef<string | null>(null);
  const markComposerAdoption = useCallback((key: string) => {
    composerAdoptionKeyRef.current = key;
    setComposerAdoptionKey(key);
  }, []);
  const clearComposerAdoption = useCallback((nextKey: string | null) => {
    const current = composerAdoptionKeyRef.current;
    if (current === null || (nextKey !== null && current === nextKey)) return;
    composerAdoptionKeyRef.current = null;
    setComposerAdoptionKey(null);
  }, []);
  // Last conversation opened under each provider tab. Switching tabs resets the
  // chat view (see the [provider] effect), so without this the user had to
  // re-pick the same session every time they came back from another tab.
  const lastOpenChatByProviderRef = useRef<Partial<Record<Provider, { key: string; base: OpenChatBase }>>>({});
  const pendingChatRestoreRef = useRef<{ key: string; base: OpenChatBase } | null>(null);
  const parkedDraftByProviderRef = useRef<Partial<Record<Provider, { cwd?: string; sidebarFolderId?: string }>>>({});
  const pendingDraftResumeRef = useRef<{ provider: Provider; cwd?: string; sidebarFolderId?: string } | null>(null);
  const [conversationImports, setConversationImports] = useState<Record<string, ConversationImportOperation>>({});
  const conversationImportsRef = useRef(conversationImports);
  useEffect(() => { conversationImportsRef.current = conversationImports; }, [conversationImports]);
  const [sideChatImportConversationIds, setSideChatImportConversationIds] = useState<Record<UiConversationSource, string | null>>({
    chatgpt: null,
    claude: null,
    gemini: null,
    'grok-web': null,
  });
  const chatRef = useRef(chat);
  useEffect(() => { chatRef.current = chat; }, [chat]);
  const setChat = useCallback((update: ConversationViewUpdate<ChatState>) => {
    setConversationView((current) => {
      const value = typeof update === 'function'
        ? (update as (current: ChatState) => ChatState)(current.value)
        : update;
      return value === current.value ? current : { ...current, value };
    });
  }, []);
  const setChatForOwner = useCallback((
    owner: ConversationViewOwner,
    update: ConversationViewUpdate<ChatState>,
  ) => {
    setConversationView((current) => updateOwnedConversationView(current, owner, update));
  }, []);
  const realtimeVoiceTranscriptRequestRef = useRef(0);
  const conversationEtagRef = useRef<string | null>(null);
  const [browserWebSendRecoveries, setBrowserWebSendRecoveries] = useState<Record<string, BrowserWebSendRecovery>>({});
  const [browserWebRecoveryBusyKeys, setBrowserWebRecoveryBusyKeys] = useState<Record<string, boolean>>({});
  const browserWebRecoveryBusyKeysRef = useRef(new Set<string>());
  const browserComposerCommandSequenceRef = useRef(0);
  const [browserComposerTextCommands, setBrowserComposerTextCommands] = useState<Record<string, { token: number; text: string; notice?: string; held?: SessionHeldKind }>>({});
  // A send that fails once the user has opened another chat has no composer to
  // return to. Park the draft and the reason on its own chat's composer instead.
  const returnUndeliveredDraft = useCallback((key: string | null, text: string, hadFiles: boolean, error: unknown) => {
    if (!key || isSendStoppedBeforeDelivery(error)) return;
    const reason = error instanceof Error && error.message ? error.message : 'Send failed.';
    const notice = [
      isSessionBusyRejection(error) ? reason : `Your message was not sent: ${reason}`,
      hadFiles ? 'Attach your files again before sending.' : '',
    ].filter(Boolean).join(' ');
    setBrowserComposerTextCommands((current) => ({
      ...current,
      [key]: { token: ++browserComposerCommandSequenceRef.current, text, notice, held: sessionHeldElsewhere(error) ?? undefined },
    }));
  }, []);
  const openChatAbortRef = useRef<AbortController | null>(null);
  const openChatRequestRef = useRef(0);
  // Update the imperative owner before React's passive effects run. Rapid
  // A -> B -> A navigation can otherwise make an async callback from the first
  // A visit look current again merely because the session key matches.
  const replaceConversationView = useCallback((
    nextKey: string | null,
    nextChat: ChatState,
    adoption?: { sourceOwner: ConversationViewOwner; tail?: 'clear' | 'move' },
  ): ConversationViewOwner | null => {
    const current = { owner: activeViewOwnerRef.current, value: chatRef.current };
    if (adoption && !nextKey) return null;
    const next = adoption
      ? adoptOwnedConversationView(current, adoption.sourceOwner, nextKey!, nextChat)
      : replaceOwnedConversationView(current, nextKey, nextChat);
    if (!next) return null;
    const previousKey = current.owner.key;
    if (previousKey && previousKey !== nextKey) {
      if (adoption?.tail === 'move') moveLiveTurnTail(previousKey, nextKey);
      else clearLiveTurnTail(previousKey);
    }
    activeViewOwnerRef.current = next.owner;
    activeKeyRef.current = nextKey;
    previousActiveTailKeyRef.current = nextKey;
    chatRef.current = nextChat;
    setConversationView(next);
    return next.owner;
  }, []);
  const shouldCheckClaudeCliLogin = provider === 'claude' && (tab === 'local' || tab === 'autoreply');
  const {claudeCliLoginRequired, setClaudeCliLoginRequired, checkingClaudeCliLogin, refreshClaudeCliLoginStatus} = useClaudeCliLoginStatus(shouldCheckClaudeCliLogin);
  const [codexCliLoginRequired, setCodexCliLoginRequired] = useState(false);
  const [providerApiKeyAttention, setProviderApiKeyAttention] = useState<'claude' | 'codex' | null>(null);
  const [checkingCodexCliLogin, setCheckingCodexCliLogin] = useState(false);
  const [antigravityCliLoginRequired, setAntigravityCliLoginRequired] = useState(false);
  const [checkingAntigravityCliLogin, setCheckingAntigravityCliLogin] = useState(false);
  const [antigravityCliStatus, setAntigravityCliStatus] = useState<AntigravityCliStatus | null>(null);
  const [grokCliLoginRequired, setGrokCliLoginRequired] = useState(false);
  const [checkingGrokCliLogin, setCheckingGrokCliLogin] = useState(false);
  const [grokCliStatus, setGrokCliStatus] = useState<GrokCliStatus | null>(null);
  const [kimiCliLoginRequired, setKimiCliLoginRequired] = useState(false);
  const [checkingKimiCliLogin, setCheckingKimiCliLogin] = useState(false);
  const [kimiCliStatus, setKimiCliStatus] = useState<KimiCliStatus | null>(null);
  const [localLlmStatus, setLocalLlmStatus] = useState<LocalLlmStatus | null>(null);
  const [metaModelApiStatus, setMetaModelApiStatus] = useState<MetaModelApiStatus | null>(null);
  const [metaModelApiStatusPhase, setMetaModelApiStatusPhase] = useState<MetaModelApiStatusPhase>('checking');
  const [metaModelApiStatusError, setMetaModelApiStatusError] = useState<string | null>(null);
  const metaModelApiStatusRequestRef = useRef(0);
  const [metaModelApiSetupOpen, setMetaModelApiSetupOpen] = useState(false);
  const [checkingLocalLlm, setCheckingLocalLlm] = useState(false);
  const [localSetupBaseUrl, setLocalSetupBaseUrl] = useState('');
  const [localSetupApiKey, setLocalSetupApiKey] = useState('');
  const [localSetupSaving, setLocalSetupSaving] = useState(false);
  const [localSetupError, setLocalSetupError] = useState<string | null>(null);
  const [startingLocalRuntimeId, setStartingLocalRuntimeId] = useState<LocalRuntimeId | null>(null);
  const [installPollingLocalRuntimeId, setInstallPollingLocalRuntimeId] = useState<LocalRuntimeId | null>(null);
  const [installingLocalModel, setInstallingLocalModel] = useState<InstallingLocalModel | null>(null);
  const [localLlmSettingsOpen, setLocalLlmSettingsOpen] = useState(false);
  const localInstallPollTokenRef = useRef(0);
  // Bumped whenever a CLI login completes, so BotControl re-resolves the account
  // emails (the codex/claude email otherwise stays blank until the next app open).
  const [accountRefreshSignal, setAccountRefreshSignal] = useState(0);
  const [projectsRefreshNonce, setProjectsRefreshNonce] = useState(0);
  const [forkSessionSource, setForkSessionSource] = useState<ForkSessionSource | null>(null);
  const [sidebarForkInfo, setSidebarForkInfo] = useState<{ provider: Provider; info: ForkInfoMap } | null>(null);
  const sidebarForkInfoRef = useRef(sidebarForkInfo);
  const handleForkInfoChange = useCallback((provider: Provider, info: ForkInfoMap) => {
    sidebarForkInfoRef.current = { provider, info };
    setSidebarForkInfo({ provider, info });
  }, []);
  const [continueSessionSource, setContinueSessionSource] = useState<ContinueSessionSource | null>(null);
  const handoffEventRef = useRef<SessionHandoffEvent | null>(null);
  const [pendingHandoff, setPendingHandoff] = useState<{
    event: SessionHandoffEvent; source: ForkSessionSource;
  } | null>(null);
  const agentRenameDepsRef = useRef<AgentSessionRenameDeps | null>(null);
  const agentRename = useAgentSessionRename(agentRenameDepsRef);
  const pendingContinuationRef = useRef<PreparedContinuation | null>(null);
  const pendingPreparedForkRef = useRef<PreparedForkDraft | null>(null);
  const pendingForkParentRef = useRef<{ provider: Provider; key: string; base: OpenChatBase } | null>(null);
  const {
    projects,
    projectPages,
    error: projectsError,
    retry: retryProjects,
    loadMore: loadMoreProjectSessions,
    retryProject: retryProjectSessions,
    toggleProjectPin,
    moveProjectPin,
    removeSession: removeCatalogSession,
    removeProject: removeCatalogProject,
    renameProject: renameCatalogProject,
    renameSession: renameCatalogSession,
    setRequiredSessionRefs,
    catalogGeneration,
  } = useSessionCatalog(provider, projectsRefreshNonce);
  const [responding, setResponding] = useState(false);
  const { workingSessionKeys, observedSessionKeys } = useSessionActivity(responding);
  const sessionAttention = useSessionAttention(activeKey);
  const refreshProjectsForTitle = useCallback(() => setProjectsRefreshNonce((value) => value + 1), []);
  const pendingSessionRows = usePendingSessionRows(projects, refreshProjectsForTitle);
  const {
    begin: beginPendingSessionRow,
    locate: locatePendingSessionRow,
    identify: identifyPendingSessionRow,
    settle: settlePendingSessionRow,
    setTitlePending: setPendingSessionTitle,
    forgetGeneratedTitle: forgetPendingGeneratedTitle,
  } = pendingSessionRows;
  const openChatPopup = useOpenChatPopup();
  const sessionCatalogReady = projects !== null;
  // NOTE: these view-toggle / size states must initialise to their SSR fallbacks
  // (NOT from localStorage) so the first client render matches the server-rendered
  // HTML. The stored values are applied after mount in the hydration effect below.
  // Reading localStorage in the initialiser causes a Next.js hydration mismatch.
  const browserOpen = useAppStore((s) => s.browserOpen);
  const sessionSideChatOpen = useAppStore((s) => s.sessionSideChatOpen);
  const setBrowserOpen = useAppStore((s) => s.setBrowserOpen);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<string | undefined>();
  const openSettings = useCallback(() => {
    setSettingsInitialCategory(undefined);
    setShowSettings(true);
  }, []);
  const openStorageSettingsInApp = useCallback(() => {
    setSettingsInitialCategory('storage');
    setShowSettings(true);
  }, []);
  // Theme defaults to dark to match SSR; the saved choice is read after mount
  // (see effect below) to avoid a hydration mismatch.
  const [theme, setTheme] = useState<ThemePreference>('dark');
  const [themeRestored, setThemeRestored] = useState(false);
  const terminalOpen = useAppStore((s) => s.terminalOpen);
  const setTerminalOpen = useAppStore((s) => s.setTerminalOpen);
  // Visibility of the sidebar BotControl sections, driven by the View menu.
  const [whatsappPanelVisible, setWhatsappPanelVisible] = useState(true);
  const [telegramPanelVisible, setTelegramPanelVisible] = useState(true);
  const [remoteResumePanelVisible, setRemoteResumePanelVisible] = useState(true);
  // App Store install state, keyed by product id. Gates add-on UI (e.g. WhatsApp).
  // Lives in the shared lib/stores/app-store.ts (real fan-out across ~20 call
  // sites); seeded synchronously below so first paint doesn't flash "nothing
  // installed" before the refresh effect below completes.
  const installedProducts = useAppStore((s) => s.installedProducts);
  const setInstalledProducts = useAppStore((s) => s.setInstalledProducts);
  useLayoutEffect(() => {
    setInstalledProducts(initialSettings.installedProducts);
    // Seed once from the server-rendered initial settings; the refresh
    // effect below immediately re-fetches the live value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Which document types an installed App Store app can preview. Mounted here,
  // once, next to the install-state sync it follows: the transcript's Open
  // preview chips read the result out of the same shared store.
  useFilePreviewHandlers();
  // Version each installed, registry-tracked app is running, keyed by product
  // id. Loaded alongside `installedProducts` well before the App Store drawer
  // is ever opened, so its card can show "Installed x.y.z" on first paint
  // instead of waiting on its own per-card fetch. See app/api/status/route.ts.
  const [installedVersions, setInstalledVersions] = useState<Record<string, string>>({});
  const [capforgeAvailable, setCapforgeAvailable] = useState<boolean | null>(null);
  const [skoolOutreachEnabled, setSkoolOutreachEnabled] = useState(initialSettings.skoolOutreachEnabled === true);
  // Free and bundled, so only the Accountant inside it depends on the Store.
  const accountantInstalled = Boolean(installedVersions[WHATSAPP_AUTOREPLY_PRODUCT_ID]);
  const telegramInstalled = installedProducts[TELEGRAM_AUTOREPLY_PRODUCT_ID] === true;
  // The shared messenger tab appears as soon as either sidecar is installed.
  const messengerInstalled = true;
  const [gmailThreadsShown, setGmailThreadsShown] = useState(false);
  const terminalHeight = useAppStore((s) => s.terminalHeight);
  const setTerminalHeight = useAppStore((s) => s.setTerminalHeight);
  const browserDockWidth = useAppStore((s) => s.browserDockWidth);
  const setBrowserDockWidth = useAppStore((s) => s.setBrowserDockWidth);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const [browserContext, setBrowserContext] = useState<BrowserContextAttachment | null>(null);

  const [computerMacroContext, setComputerMacroContext] = useState<ComputerMacroContextAttachment | null>(null);

  const hideInternalBrowserForCredentialDraft = useCallback(() => {
    // WebContentsView is a native sibling above Chromium's renderer. Hide it
    // immediately before mounting a credential modal instead of waiting for
    // the browser dock's React cleanup/effect cycle, otherwise it can briefly
    // keep intercepting the modal's Save button after OAuth completion.
    void window.claudeSessions?.internalBrowser?.setBounds?.({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false,
    }).catch(() => {});
    setBrowserOpen(false);
  }, []);

  useEffect(() => {
    return window.claudeSessions?.internalBrowser?.onPostizCaptureCompleted?.((payload) => {
      const provider = typeof payload?.provider === 'string' ? payload.provider : '';
      const rawValues = payload?.values && typeof payload.values === 'object' && !Array.isArray(payload.values)
        ? payload.values as Record<string, unknown>
        : {};
      const values = Object.fromEntries(
        Object.entries(rawValues).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
      if (!provider || Object.keys(values).length === 0) return;
      hideInternalBrowserForCredentialDraft();
      setPostizCaptureCompletion({ id: Date.now(), provider, values });
      setAppStoreOpen(true);
    });
  }, [hideInternalBrowserForCredentialDraft]);
  useEffect(() => {
    return window.claudeSessions?.crm?.onOauthSetupCompleted?.((payload) => {
      const provider = payload?.provider === 'google' || payload?.provider === 'microsoft'
        ? payload.provider
        : null;
      const rawValues = payload?.values && typeof payload.values === 'object' && !Array.isArray(payload.values)
        ? payload.values as Record<string, unknown>
        : {};
      const values = Object.fromEntries(
        Object.entries(rawValues).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
      if (!provider || Object.keys(values).length === 0) return;
      setCrmOauthCaptureCompletion({ id: Date.now(), provider, values });
      setAppStoreOpen(true);
    });
  }, []);
  useEffect(() => {
    return window.claudeSessions?.crm?.onWindowError?.((payload) => {
      const message = typeof payload?.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : 'The Comp AI CRM window stopped unexpectedly.';
      setCrmDesktopError(message);
      setAppStoreOpen(true);
    });
  }, []);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const sideChatAnchorRef = useRef<HTMLButtonElement>(null);
  const browserContextMemoryByKeyRef = useRef<Map<string, string>>(new Map());
  const computerMacroContextRef = useRef<ComputerMacroContextAttachment | null>(null);
  // Guards against re-applying the settings' defaultProvider after the user
  // has already switched tabs — this effect can refire when the agent model
  // options load (see its dependency array), and each refire's fetch would
  // otherwise clobber a manual provider switch mid-flight.
  const defaultProviderAppliedRef = useRef(true);

  // Tracks send/fetch URLs for the active session's chat input.
  // Stored separately from `chat` so it doesn't thrash on every message poll.
  const [sessionNav, setSessionNav] = useState<{ sendUrl: string; fetchUrl: string } | null>(null);
  useEffect(() => {
    const refs: Array<{ slug?: string; sessionId: string }> = [];
    const selectedUrl = sessionNav?.sendUrl || sessionNav?.fetchUrl || chat.retryUrl;
    if (activeKey?.startsWith(`${provider}:`) && isAgentCliSource(chat.source) && selectedUrl) {
      const selected = localSessionIdsFromSendUrl(selectedUrl);
      if (selected) refs.push(selected);
    }
    const prefix = `${provider}\0`;
    for (const key of workingSessionKeys) {
      if (key.startsWith(prefix)) refs.push({ sessionId: key.slice(prefix.length) });
    }
    setRequiredSessionRefs(refs);
  }, [activeKey, chat.retryUrl, chat.source, provider, sessionNav, setRequiredSessionRefs, workingSessionKeys]);
  const sessionNavRef = useRef(sessionNav);
  const replaceSessionNav = useCallback((next: { sendUrl: string; fetchUrl: string } | null) => {
    sessionNavRef.current = next;
    setSessionNav(next);
  }, []);
  const [contextControl, setContextControl] = useState<ContextControlState | null>(null);
  // `/goal` state for the active session's chat key, driven by `{type:'goal'}`
  // stream events from a send and by a status fetch on session open (so a goal
  // set in an earlier visit still shows after switching sessions or resuming).
  const [goalByKey, setGoalByKey] = useState<Record<string, GoalUiState | null>>({});
  // Transient "what the goal loop is doing right now" indicator (checking vs.
  // verdict), cleared as soon as real turn content resumes or a new send/
  // session switch starts. Goal-loop state is stream-only; the usage-limit
  // variant can additionally be restored from its process-owned live registry.
  const [goalLiveStatus, setGoalLiveStatus] = useState<GoalLiveStatus | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  // Becomes true after the first client effect applies persisted view state.
  const [viewHydrated, setViewHydrated] = useState(false);
  const [reviewRefreshToken, setReviewRefreshToken] = useState(0);
  const [reviewFocus, setReviewFocus] = useState<{ baselineId: string; token: number; filePath?: string } | null>(null);
  const [chatReviewSummary, setChatReviewSummary] = useState<MessageChangeSummary | null>(null);
  const [turnBaselinesByKey, setTurnBaselinesByKey] = useState<Record<string, TurnBaseline>>({});
  const [gitReviewAvailabilityByUrl, setGitReviewAvailabilityByUrl] = useState<Record<string, boolean>>({});
  const gitReviewAvailabilityRef = useRef<Record<string, boolean>>({});
  const [reattachedTurnView, setReattachedTurnView] = useState<ReattachedTurnView | null>(null);
  const [openingSettingsEpoch, setOpeningSettingsEpoch] = useState<number | null>(null);
  useSessionOpenTiming({
    key: activeKey,
    readable: !chat.loading && chat.messages !== null,
    synced: openingSettingsEpoch === null && !chat.loading && (chat.providerTurnLifecycle === 'active' || chat.providerTurnLifecycle === 'inactive'),
  });
  const [sendPreparing, setSendPreparing] = useState(false);
  const workerTranscriptCandidate = sessionNav ? workerSessionPageUrl(sessionNav.fetchUrl) : null;
  const workerNavigationEpoch = openChatRequestRef.current;
  const workerSessionProvider = sessionNav
    ? providerFromLocalSendUrl(sessionNav.sendUrl, provider)
    : null;
  const workerTranscriptUrl = shouldObserveWorkerTranscript({
    workerEligible: !!workerTranscriptCandidate,
    sendPreparing,
    responding,
    activeKey,
    navigationEpoch: workerNavigationEpoch,
    provider: workerSessionProvider,
    reattachedTurn: reattachedTurnView,
  }) ? workerTranscriptCandidate : null;
  const sessionAuxiliaryReady = useSessionAuxiliaryReady(
    activeKey ? `${activeKey}:${openChatRequestRef.current}` : null,
    !chat.loading && !chat.error && chat.messages !== null && (!workerTranscriptUrl || chat.transcriptReady === true),
  );
  const workerLoadEarlierRef = useRef<{ owner: ConversationViewOwner; load: () => Promise<boolean> } | null>(null);
  const [workerHasEarlier, setWorkerHasEarlier] = useState(false);
  const [workerLoadingEarlier, setWorkerLoadingEarlier] = useState(false);
  const [workerHistoryLoadProgress, setWorkerHistoryLoadProgress] = useState<SessionTranscriptHistoryLoadProgress | null>(null);
  const [workerReadError, setWorkerReadError] = useState<string | null>(null);
  const applyWorkerTranscriptReadError = useCallback((
    message: string | null,
    owner: { readonly conversationKey: string | null; readonly navigationEpoch: number },
  ) => {
    if (owner.conversationKey !== activeViewOwnerRef.current.key
      || owner.navigationEpoch !== openChatRequestRef.current) return;
    setWorkerReadError(message);
  }, []);
  const applyWorkerTranscriptSnapshot = useCallback((value: {
    readonly conversationKey: string | null;
    readonly navigationEpoch: number;
    readonly messages: readonly ChatMessage[];
    readonly conversation: { readonly cwd: string; readonly lifecycle: { readonly status: 'active' | 'inactive' | 'unavailable' }; readonly title: { readonly status: 'available'; readonly value: string } | { readonly status: 'unavailable' } };
    readonly hasEarlier: boolean;
    readonly loadingEarlier: boolean;
    readonly historyLoadProgress?: SessionTranscriptHistoryLoadProgress | null;
    readonly loadEarlier: () => Promise<boolean>;
    readonly settingsReady?: boolean;
    readonly validated?: boolean;
  }) => {
    const key = activeKeyRef.current;
    const owner = activeViewOwnerRef.current;
    if (!key || value.conversationKey !== key || value.navigationEpoch !== openChatRequestRef.current
      || owner.key !== key) return;
    workerLoadEarlierRef.current = { owner, load: value.loadEarlier };
    setWorkerHasEarlier(value.hasEarlier);
    setWorkerLoadingEarlier(value.loadingEarlier);
    setWorkerHistoryLoadProgress(value.historyLoadProgress ?? null);
    setChatForOwner(owner, (current) => {
      if (!workerTranscriptUrl || !isAgentCliSource(current.source)) return current;
      // The bridge unmounts while a turn runs and remounts seeded from its
      // pre-turn history cache. Over a transcript that was already confirmed,
      // that seed would drop the new turn until the fresh read lands, shrinking
      // the transcript so the browser clamps scrollTop onto the previous answer.
      if (value.validated === false && current.transcriptReady === true) return current;
      const messages = current.messages?.length === value.messages.length
        && current.messages.every((message, index) => message === value.messages[index])
        ? current.messages
        : [...value.messages];
      const title = value.conversation.title.status === 'available' ? value.conversation.title.value : current.title;
      const lifecycle = value.settingsReady === false ? 'unavailable' : value.conversation.lifecycle.status;
      const providerTurnActive = value.conversation.lifecycle.status === 'unavailable'
        ? current.providerTurnActive
        : value.conversation.lifecycle.status === 'active';
      // A validated worker snapshot owns transcript paging from this point on.
      // Do not let an overlapping legacy read keep the shared loading row stuck.
      const page = current.page?.loadingEarlier
        ? { ...current.page, loadingEarlier: false }
        : current.page;
      if (messages === current.messages
        && current.cwd === value.conversation.cwd
        && current.title === title
        && !current.loading
        && page === current.page
        && current.transcriptReady === (value.settingsReady !== false)
        && current.workerEarlierPending === value.hasEarlier
        && current.providerTurnLifecycle === lifecycle
        && current.providerTurnActive === providerTurnActive) return current;
      return {
        ...current,
        messages,
        workerEarlierPending: value.hasEarlier,
        loading: false,
        transcriptReady: value.settingsReady !== false,
        cwd: value.conversation.cwd,
        title,
        ...(page === current.page ? {} : { page }),
        providerTurnLifecycle: lifecycle,
        ...(value.conversation.lifecycle.status === 'unavailable'
          ? {}
          : { providerTurnActive }),
      };
    });
  }, [setChatForOwner, workerTranscriptUrl]);
  useEffect(() => {
    setWorkerHistoryLoadProgress(null);
    if (workerTranscriptUrl) return;
    workerLoadEarlierRef.current = null;
    setWorkerHasEarlier(false);
    setWorkerLoadingEarlier(false);
    setWorkerHistoryLoadProgress(null);
    setWorkerReadError(null);
  }, [workerTranscriptUrl]);
  // Upload/context/baseline preparation has already consumed the composer's
  // draft but has not started a controllable request yet.
  const sendPreparingRef = useRef(false);
  // Tracks whether a user-initiated send is in flight. Polling skips updates
  // while this is true so it doesn't overwrite optimistic messages.
  const sendingRef = useRef(false);
  const messageSendGateRef = useRef<RendererMessageSendGate | null>(null);
  if (!messageSendGateRef.current) messageSendGateRef.current = createRendererMessageSendGate();
  // Cortex Reflex is an externally owned provider process. It must disable a
  // concurrent typed send without borrowing `responding`, which would falsely
  // expose Cortex's Stop/steer controls for a process this renderer cannot own.
  const [remoteResumeObservation, setRemoteResumeObservation] = useState<RemoteResumeObservation | null>(null);
  const remoteResumeObservationRef = useRef<RemoteResumeObservation | null>(null);
  const [steeringState, setSteeringState] = useState<SteeringUiState>('idle');
  const [steeringError, setSteeringError] = useState<string | null>(null);
  const streamControlRef = useRef<ActiveStreamControl | null>(null);
  // Stop pressed before the turn could be interrupted: while the send was still
  // preparing, or (by send token) before the route published its turnId.
  const sendPrepStopRequestedRef = useRef(false);
  const stoppedDetachedSendTokenRef = useRef<string | null>(null);
  // Opening another conversation must never wait on, or be refused by, the
  // previous one's send. That send keeps delivering to its captured URL; it
  // just stops owning the gate and the busy flags the next view reads, exactly
  // as a stream already does when the user switches away mid-turn.
  const detachSendFromView = useCallback(() => {
    const lease = messageSendGateRef.current!.detach();
    if (!lease) return;
    // A Stop pressed while preparing still applies once the send is detached.
    if (sendPrepStopRequestedRef.current) stoppedDetachedSendTokenRef.current = lease.token;
    sendPreparingRef.current = false;
    sendPrepStopRequestedRef.current = false;
    sendingRef.current = false;
    setSendPreparing(false);
  }, []);
  const pendingTurnStopTokenRef = useRef<string | null>(null);
  const activeTurnRendererRef = useRef<{ startKey: string | null; renderer: LocalTurnRenderer } | null>(null);
  const pendingSteerSubmissionsRef = useRef(new Map<string, { text: string; timestamp: string }>());
  const appendedSteerRowsRef = useRef(new Set<string>());
  const appliedSteerIdsRef = useRef(new Set<string>());
  const steerRequestAbortRef = useRef<AbortController | null>(null);
  const [draftSendEnabled, setDraftSendEnabled] = useState(false);
  const draftSendRef = useRef<((text: string, files?: File[], options?: VoiceTurnOptions) => Promise<void>) | null>(null);
  // Detaches a first-turn creation stream when the user leaves its draft, the
  // same way an existing-session stream is abandoned. Without it the stream
  // kept the renderer's single send lease until the turn ended, so every send
  // in the conversation the user moved to was silently dropped.
  const draftStreamAbortRef = useRef<AbortController | null>(null);
  // True while a ChatGPT-web reply is actively streaming into the last bubble, so
  // the thinking dots give way to the growing text (composer stays disabled).
  const [streamingReply, setStreamingReply] = useState(false);
  const { clearUsageLimitRuntimeWait, restoreUsageLimitWait } = useUsageLimitRuntimeWait({
    activeKeyRef,
    streamControlRef,
    setGoalLiveStatus,
    setResponding,
    setStreamingReply,
  });
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const pendingApprovalRef = useRef(pendingApproval);
  pendingApprovalRef.current = pendingApproval;
  const petWasRespondingRef = useRef(false);
  const petTurnContextRef = useRef<string | null>(null);

  useEffect(() => {
    const pet = getDesktopPetMainBridge();
    if (!pet) return;

    if (responding && !petWasRespondingRef.current) {
      petTurnContextRef.current = activeKey;
    }
    const respondingOnActiveConversation = responding && petTurnContextRef.current === activeKey;
    const externalTurnOnActiveConversation = chat.providerTurnActive === true && !responding;
    const activity: PetActivity = pendingApproval
      ? 'waiting'
      : respondingOnActiveConversation
        ? (streamingReply ? 'review' : 'running')
        : externalTurnOnActiveConversation
          ? 'running'
          : chat.error
            ? 'failed'
            : 'idle';

    void pet.setActivity({ activity, contextId: activeKey }).catch(() => undefined);
    petWasRespondingRef.current = responding;
    if (!responding) petTurnContextRef.current = null;
  }, [activeKey, chat.error, chat.providerTurnActive, pendingApproval, responding, streamingReply]);
  const [voiceApproval, setVoiceApproval] = useState<PendingVoiceApproval | null>(null);
  const realtimeVoiceApprovalIdRef = useRef<string | null>(null);
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(
    normalizePermissionMode(initialSettings.permissionMode),
  );
  const [globalPermissionMode, setGlobalPermissionMode] = useState<PermissionMode>(
    normalizePermissionMode(initialSettings.permissionMode),
  );
  const permissionModeRef = useRef(permissionMode);
  permissionModeRef.current = permissionMode;
  const [ponytailMode, setPonytailMode] = useState<PonytailMode>(DEFAULT_PONYTAIL_MODE);
  const ponytailModeRef = useRef(ponytailMode);
  ponytailModeRef.current = ponytailMode;
  const [draftResponseStyleOverride, setDraftResponseStyleOverride] = useState<Extract<ResponseStyleSessionOverride, string>>('inherit');
  const draftResponseStyleOverrideRef = useRef(draftResponseStyleOverride);
  draftResponseStyleOverrideRef.current = draftResponseStyleOverride;
  const [computerControlEnabled, setComputerControlEnabled] = useState(false);
  const {
    backend: computerBackend,
    adopt: adoptComputerBackend,
    change: changeComputerBackend,
  } = useComputerBackend(null, null, alertComputerBackendError);
  // Dive (Skydive-style voice computer-use) needs an eligible ChatGPT
  // subscription (pro), the CUA driver, and — on macOS only — Screen Recording
  // plus Accessibility. Windows has no equivalent grant probe, so its unknown
  // permission fields do not block Dive. The plan gate disables the button; a
  // missing macOS grant keeps it clickable so the click itself can open the
  // exact Settings pane.
  // Preflight re-runs on every click and whenever the window regains focus,
  // so grants given in Settings (or after a restart) unblock without the
  // session having to change.
  const [divePreflight, setDivePreflight] = useState<{
    block: DiveBlockReason | null; accessibility: string; screenRecording: string;
  }>({ block: 'plan', accessibility: 'unknown', screenRecording: 'unknown' });
  const [diveAccessBusy, setDiveAccessBusy] = useState(false);
  const refreshDivePreflight = useCallback(async () => {
    if (!isAgentCliSource(chat.source)) {
      const next = { block: 'plan' as DiveBlockReason | null, accessibility: 'unknown', screenRecording: 'unknown' };
      setDivePreflight(next);
      return next;
    }
    const selectedUrl = sessionNav?.sendUrl || sessionNav?.fetchUrl || chat.retryUrl;
    const selected = selectedUrl ? localSessionIdsFromSendUrl(selectedUrl) : null;
    const params = new URLSearchParams({
      provider: 'codex',
      slug: selected?.slug ?? '',
      sessionId: selected?.sessionId ?? '',
    });
    try {
      const response = await fetch(`/api/computer-dive/preflight?${params.toString()}`, { cache: 'no-store' });
      const data = await response.json().catch(() => null);
      const accessibility = data?.accessibility === 'granted' ? 'granted' : data?.accessibility === 'denied' ? 'denied' : 'unknown';
      const screenRecording = data?.screenRecording === 'granted' ? 'granted' : data?.screenRecording === 'denied' ? 'denied' : 'unknown';
      const driverInstalled = data?.driverInstalled === true;
      const platform = data?.platform === 'darwin' || data?.platform === 'win32' ? data.platform : 'unknown';
      const next = {
        block: resolveDiveBlock({ planEligible: isDivePlanEligible(data?.planType), platform, accessibility, screenRecording, driverInstalled }),
        accessibility, screenRecording,
      };
      setDivePreflight(next);
      return next;
    } catch {
      const next = { block: 'permissions' as DiveBlockReason | null, accessibility: 'unknown', screenRecording: 'unknown' };
      setDivePreflight(next);
      return next;
    }
  }, [chat.source, sessionNav?.sendUrl, sessionNav?.fetchUrl, chat.retryUrl]);
  useEffect(() => {
    let dead = false;
    void refreshDivePreflight().catch(() => {});
    const onFocus = () => { if (!dead) void refreshDivePreflight().catch(() => {}); };
    window.addEventListener('focus', onFocus);
    return () => { dead = true; window.removeEventListener('focus', onFocus); };
  }, [refreshDivePreflight]);
  // The View menu's Dive item is greyed out on a plan without it.
  useEffect(() => { window.claudeSessions?.view?.setDiveAvailable?.(divePreflight.block !== 'plan'); }, [divePreflight.block]);
  // Click-to-grant: re-probe, then open the first still-missing pane so the
  // user can switch Cortex on. Driver provisioning is different: the same
  // click waits for the shared installer and then continues into Dive.
  const requestDiveAccess = useCallback(async (): Promise<DiveBlockReason | null> => {
    const preflight = await refreshDivePreflight().catch(() => null);
    if (!preflight || (preflight.block !== 'permissions' && preflight.block !== 'driver')) return preflight?.block ?? 'permissions';
    if (preflight.block === 'driver') {
      setDiveAccessBusy(true);
      try {
        const result = await installDiveDriverAndWait();
        if (result !== 'ready') return 'driver';
        const ready = await refreshDivePreflight().catch(() => null);
        return ready ? ready.block : 'driver';
      } finally {
        setDiveAccessBusy(false);
      }
    }
    const selectedUrl = sessionNav?.sendUrl || sessionNav?.fetchUrl || chat.retryUrl;
    const selected = selectedUrl ? localSessionIdsFromSendUrl(selectedUrl) : null;
    // No open session: the server falls back to an app-level probe identity,
    // because these grants belong to Cortex itself. Never go silent here.
    const target = preflight.screenRecording !== 'granted' ? 'screen-recording' : 'accessibility';
    try {
      await fetch('/api/computer-dive/preflight', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ target, provider: 'codex', slug: selected?.slug ?? '', sessionId: selected?.sessionId ?? '' }),
      });
    } catch { /* pane failed to open; the hint stays put */ }
    return 'permissions';
  }, [refreshDivePreflight, sessionNav?.sendUrl, sessionNav?.fetchUrl, chat.retryUrl]);
  const [obsidianEnabled, setObsidianEnabled] = useState(false);
  const [capforgeEnabled, setCapforgeEnabled] = useState(false);
  const [reaEnabled, setReaEnabled] = useState(false);
  const [builderEnabled, setBuilderEnabled] = useState(false);
  const pointerContextSetting = usePointerContextSetting({ sendUrl: sessionNav?.sendUrl });
  const [chromeDevToolsTarget, setChromeDevToolsTarget] = useState<ChromeDevToolsTarget>('isolated');
  const [savingChromeDevToolsTarget, setSavingChromeDevToolsTarget] = useState(false);
  const voiceNarration = useAppStore((s) => s.voiceNarration);
  const setVoiceNarration = useAppStore((s) => s.setVoiceNarration);
  const voiceMode = useAppStore((s) => s.voiceMode);
  const setVoiceMode = useAppStore((s) => s.setVoiceMode);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const voiceFilter = useAppStore((s) => s.voiceFilter);
  const setVoiceFilter = useAppStore((s) => s.setVoiceFilter);
  const voicePersona = useAppStore((s) => s.voicePersona);
  const setVoicePersona = useAppStore((s) => s.setVoicePersona);
  const [defaultVoicePersona, setDefaultVoicePersona] = useState<RealtimePersonaId>(
    normalizeRealtimePersona(initialSettings.defaultRealtimeVoicePersona),
  );
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(initialSettings.autoUpdateEnabled === true);
  const [fontScale, setFontScale] = useState(normalizeFontScale(initialSettings.fontScale));
  const [savingPermissionMode, setSavingPermissionMode] = useState(false);
  const [savingPonytailMode, setSavingPonytailMode] = useState(false);
  const [savingComputerControl, setSavingComputerControl] = useState(false);
  const [savingObsidian, setSavingObsidian] = useState(false);
  const [savingCapforge, setSavingCapforge] = useState(false);
  const [savingRea, setSavingRea] = useState(false);
  const [agentModelByProvider, setAgentModelByProvider] = useState<Record<Provider, string>>(() => initialAgentModels(initialSettings));
  const [agentReasoningByProvider, setAgentReasoningByProvider] = useState<Record<Provider, ReasoningLevel>>(() => initialAgentReasoning(initialSettings));
  const [agentFastModeByProvider, setAgentFastModeByProvider] = useState<Record<Provider, boolean>>(() => initialAgentFastModes(initialSettings));
  const [agentConfigSaveByProvider, setAgentConfigSaveByProvider] = useState<Partial<Record<Provider, AgentConfigSaveState>>>({});
  const agentConfigSavePendingRef = useRef<Record<Provider, boolean>>({
    claude: false,
    codex: false,
    meta: false,
    local: false,
    antigravity: false,
    grok: false,
    kimi: false,
  });
  // Catalog and settings fetches are intentionally async. Track an edit per
  // provider so an older response cannot overwrite the model the user just
  // selected (especially important for Meta's isolated app-server harness).
  const agentModelSelectionVersionRef = useRef<Record<Provider, number>>({
    claude: 0,
    codex: 0,
    meta: 0,
    local: 0,
    antigravity: 0,
    grok: 0,
    kimi: 0,
  });
  const [agentModelOptionsByProvider, setAgentModelOptionsByProvider] = useState<Record<Provider, AgentModelOption[]>>(() => ({
    claude: FALLBACK_AGENT_MODEL_OPTIONS.claude,
    codex: FALLBACK_AGENT_MODEL_OPTIONS.codex,
    meta: FALLBACK_AGENT_MODEL_OPTIONS.meta,
    local: FALLBACK_AGENT_MODEL_OPTIONS.local,
    antigravity: FALLBACK_AGENT_MODEL_OPTIONS.antigravity,
    grok: FALLBACK_AGENT_MODEL_OPTIONS.grok,
    kimi: FALLBACK_AGENT_MODEL_OPTIONS.kimi,
  }));
  const clearLocalAgentModelState = useCallback(() => {
    setAgentModelOptionsByProvider((prev) => (prev.local.length ? { ...prev, local: [] } : prev));
    setAgentModelByProvider((prev) => (prev.local ? { ...prev, local: '' } : prev));
    setAgentReasoningByProvider((prev) => (prev.local === 'medium' ? prev : { ...prev, local: 'medium' }));
  }, []);
  // Native skills each provider's CLI ships, for the composer's `/` picker.
  // Fetched lazily per provider (see refreshSkills) and passed to ChatView.
  const [skillsByProvider, setSkillsByProvider] = useState<Record<Provider, SkillEntry[]>>(() => ({
    claude: [],
    codex: [],
    meta: [],
    local: [],
    antigravity: [],
    grok: [],
    kimi: [],
  }));
  // Whether the `/mcp` manager modal is open (opened from the composer).
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [mcpModalInitialView, setMcpModalInitialView] = useState<'mcp' | 'plugins'>('mcp');
  const [usageOpen, setUsageOpen] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderTargetRequest, setBuilderTargetRequest] = useState<BuilderTargetRequest | null>(null);
  // Cortex Builder needs a Builder Pass: without an active one the studio never
  // opens and the pass is offered instead. Only a verdict the service gave
  // blocks; an unreachable service lets the user in (publishing is still refused server-side).
  const openBuilderWithPass = useCallback(async () => {
    try {
      const pass = await apiClient.get<BuilderPassStatus>('/api/builder/pass');
      if (!pass.active && pass.authoritative) {
        window.dispatchEvent(new Event(BUILDER_PASS_OFFER_EVENT));
        return;
      }
    } catch {
      // Could not ask: do not lock the user out of a tool they may have paid for.
    }
    setBuilderOpen(true);
  }, []);
  // The Builder overlay is intentionally opt-in. Keep its status separately so
  // a Builder workspace conversation can expose real release progress while
  // the larger release studio remains closed in the background.
  const [builderStatus, setBuilderStatus] = useState<BuilderStatus | null>(null);
  const consumedBuilderOverlayRequestRef = useRef<number | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [voiceApiKeySetupNotice, setVoiceApiKeySetupNotice] = useState<string | null>(null);
  const activeLocalSession = useMemo(() => activeLocalSessionFromKey(activeKey), [activeKey]);
  const sessionWorkbenchOwner = activeLocalSession
    ? `session:${activeLocalSession.provider}:${activeLocalSession.sessionId}`
    : activeKey ? `conversation:${activeKey}`
      : isAgentCliSource(chat.source) ? `conversation:draft:${provider}` : '';
  const activeMobileEmulatorOwner = activeLocalSession
    ? mobileEmulatorSessionOwner(activeLocalSession.provider, activeLocalSession.sessionId)
    : mobileEmulatorDraftOwner(provider);
  const nativeViewOcclusionCount = useNativeViewOcclusionCount();

  const revealMobileEmulator = useCallback(() => {
    if (!sessionWorkbenchOwner) return;
    openSessionWorkbenchTab(sessionWorkbenchOwner, {
      kind: 'mobile-emulator',
      title: t_header('mobileEmulator'),
    });
    setSimulatorOpen(true);
  }, [sessionWorkbenchOwner, t_header]);

  const revealTerminal = useCallback(() => {
    if (!sessionWorkbenchOwner) return;
    openSessionWorkbenchTab(sessionWorkbenchOwner, { kind: 'terminal', title: t_header('terminal') });
    setTerminalOpen(true);
  }, [sessionWorkbenchOwner, t_header]);

  const revealBrowser = useCallback(() => {
    if (!sessionWorkbenchOwner) return;
    openSessionWorkbenchTab(sessionWorkbenchOwner, { kind: 'browser', title: ui('browser') });
    setBrowserOpen(true);
  }, [ui, sessionWorkbenchOwner]);

  const toggleMobileEmulator = useCallback(() => {
    if (!sessionWorkbenchOwner) return;
    const workbench = getSessionWorkbench(sessionWorkbenchOwner);
    const mobileTab = workbench.tabs.find((candidate) => candidate.kind === 'mobile-emulator');
    if (!mobileTab) {
      revealMobileEmulator();
      return;
    }
    if (workbench.activeTabId !== mobileTab.id) {
      activateSessionWorkbenchTab(sessionWorkbenchOwner, mobileTab.id);
      setSimulatorOpen(true);
      return;
    }
    setSimulatorOpen(false);
  }, [revealMobileEmulator, sessionWorkbenchOwner]);

  // Native View menu → renderer: a checkbox click flips the matching visibility.
  useEffect(() => {
    const setterByKey: Record<Exclude<ViewToggleKey, 'simulator'>, (updater: (prev: boolean) => boolean) => void> = {
      terminal: setTerminalOpen,
      browser: setBrowserOpen,
      changes: setReviewOpen,
      whatsapp: setWhatsappPanelVisible,
      telegram: setTelegramPanelVisible,
      remoteResume: setRemoteResumePanelVisible,
    };
    return window.claudeSessions?.view?.onToggle?.((key) => {
      if (key === 'simulator') {
        if (!isAgentCliSource(chatRef.current.source)) {
          setSimulatorOpen(false);
          return;
        }
        toggleMobileEmulator();
        return;
      }
      setterByKey[key]?.((prev) => !prev);
    });
  }, [setBrowserOpen, setTerminalOpen, toggleMobileEmulator]);

  useEffect(() => window.claudeSessions?.internalBrowser?.onVoiceApiKeyCreated?.((payload) => {
    const provider = payload?.provider;
    const key = payload?.key;
    if ((provider !== 'openai' && provider !== 'elevenlabs') || typeof key !== 'string' || !key.trim()) return;

    void (async () => {
      try {
        const body = provider === 'openai'
          ? { openaiApiKey: key.trim() }
          : { elevenLabsApiKey: key.trim() };
        await apiClient.put('/api/voice/tts-config', body);
        setVoiceApiKeySetupNotice(`${provider === 'openai' ? 'OpenAI' : 'ElevenLabs'} key saved locally for Voice TTS.`);
      } catch (error) {
        setVoiceApiKeySetupNotice(error instanceof Error ? error.message : 'Could not save the generated API key');
      }
    })();
  }), []);

  // Restore persisted view-toggle / size state before the browser paints. Keeping the
  // SSR-safe defaults for hydration avoids a mismatch, while useLayoutEffect prevents
  // a visible jump from those defaults to the saved layout on app launch.
  useLayoutEffect(() => {
    // Tool resources are session-owned and process-local. Never attach a
    // previous global visibility flag to whichever conversation opens first.
    setBrowserOpen(false);
    // Device panes are opt-in runtime surfaces; never reactivate one on launch.
    setSimulatorOpen(false);
    setSidebarOpen(loadStoredBool(SIDEBAR_OPEN_STORAGE_KEY, true));
    setTerminalOpen(false);
    setReviewOpen(loadStoredBool(VIEW_TOGGLE_STORAGE_KEYS.changes, false));
    setWhatsappPanelVisible(loadStoredBool(VIEW_TOGGLE_STORAGE_KEYS.whatsapp, true));
    setTelegramPanelVisible(loadStoredBool(VIEW_TOGGLE_STORAGE_KEYS.telegram, true));
    setRemoteResumePanelVisible(loadStoredBool(VIEW_TOGGLE_STORAGE_KEYS.remoteResume, true));
    setTerminalHeight(loadStoredNumber(TERMINAL_HEIGHT_STORAGE_KEY, TERMINAL_DEFAULT_HEIGHT));
    setBrowserDockWidth(loadStoredNumber(BROWSER_DOCK_WIDTH_STORAGE_KEY, BROWSER_DOCK_DEFAULT_WIDTH));
    setSidebarWidth(loadStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, SIDEBAR_DEFAULT_WIDTH));
    setViewHydrated(true);
  }, []);

  useEffect(() => {
    if (!viewHydrated) return;
    saveStoredBool(SIDEBAR_OPEN_STORAGE_KEY, sidebarOpen);
  }, [sidebarOpen, viewHydrated]);

  // Kick off the Knowledge Graph's first full heuristic index as soon as the
  // session catalog has reached its first usable generation. The graph build
  // is optional startup work and can synchronously occupy the server process;
  // starting it before catalog paging made the third page miss its 12 s bound.
  // The route remains idempotent and persists its own done flag.
  useEffect(() => {
    if (!sessionCatalogReady) return;
    const timer = window.setTimeout(() => {
      apiClient.post('/api/knowledge-graph/bootstrap?omitStatus=1').catch(() => { });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionCatalogReady]);

  // Cmd/Ctrl+Shift+F opens the global conversation search palette; plain
  // Cmd/Ctrl+F is find-in-session (components/chat/find).
  const toggleGlobalSearch = useCallback(() => setGlobalSearchOpen((open) => !open), []);
  const globalSearchShortcut = usePlatformShortcut('f', { shift: true });
  const sideChatShortcut = usePlatformShortcut('k', { shift: true });

  // Renderer → native View menu: push current visibility (and persist it) so the
  // menu checkmarks track both menu clicks and the in-app header buttons.
  useEffect(() => {
    // Don't persist until the stored state has been read back in, otherwise the
    // initial default values would overwrite the user's saved layout on mount.
    if (!viewHydrated) return;
    const state: Record<ViewToggleKey, boolean> = {
      terminal: terminalOpen,
      browser: browserOpen,
      simulator: simulatorOpen,
      changes: reviewOpen,
      whatsapp: whatsappPanelVisible,
      telegram: telegramPanelVisible,
      remoteResume: remoteResumePanelVisible,
    };
    (Object.keys(state) as ViewToggleKey[]).forEach((key) => {
      saveStoredBool(VIEW_TOGGLE_STORAGE_KEYS[key], state[key]);
    });
    window.claudeSessions?.view?.setState?.(state);
  }, [viewHydrated, terminalOpen, browserOpen, simulatorOpen, reviewOpen, whatsappPanelVisible, telegramPanelVisible, remoteResumePanelVisible]);

  useEffect(() => {
    if (!isAgentCliSource(chat.source)) setSimulatorOpen(false);
  }, [chat.source]);

  useEffect(() => {
    const ios = window.claudeSessions?.iosSimulator;
    const android = window.claudeSessions?.androidEmulator;
    if ((!ios && !android) || !activeLocalSession) return;
    const owner = mobileEmulatorSessionOwner(activeLocalSession.provider, activeLocalSession.sessionId);
    const onActivity = (payload: { owner: string; active: boolean; action: string }) => {
      if (!payload.active || payload.owner !== owner) return;
      // Build/run has its own proven launch event. Do not reveal the pane merely
      // because a build started or failed before anything reached the device.
      if (payload.action === 'build_run') return;
      revealMobileEmulator();
    };
    const removeIosActivity = ios?.onAgentActivity(onActivity) ?? (() => undefined);
    const removeAndroidActivity = android?.onAgentActivity(onActivity) ?? (() => undefined);
    const removeLaunch = ios?.onLaunch?.((payload) => {
      if (payload.owner !== owner) return;
      revealMobileEmulator();
    }) ?? (() => undefined);
    const removeAndroidLaunch = android?.onLaunch?.((payload) => {
      if (payload.owner !== owner) return;
      revealMobileEmulator();
    }) ?? (() => undefined);
    return () => {
      removeIosActivity();
      removeAndroidActivity();
      removeLaunch();
      removeAndroidLaunch();
    };
  }, [activeLocalSession, revealMobileEmulator]);

  const updateBrowserContextFromSnapshot = useCallback((snapshot: BrowserSnapshot) => {
    setBrowserContext(browserAttachmentFromSnapshot(snapshot));
  }, []);

  const whopPurchaseRestore = useWhopPurchaseRestore({
    browserVisible: browserOpen,
    onOpened: (snapshot) => {
      setBrowserOpen(true);
      setBrowserContext(null);
      whopPurchaseRestore.consumeSnapshot(snapshot);
    },
    onRestored: () => {
      setBrowserOpen(false);
      setBrowserContext(null);
      setAppStoreCheckoutCompletion((value) => value + 1);
      setAppStoreOpen(true);
    },
  });

  const handleBrowserSnapshotChange = useCallback((snapshot: BrowserSnapshot) => {
    const receiptId = whopReceiptIdFromCheckoutSuccessUrl(snapshot.url);
    if (appStoreCheckoutPendingRef.current && receiptId) {
      appStoreCheckoutPendingRef.current = false;
      void (async () => {
        await apiClient.post('/api/appstore/subscription', { action: 'receipt', receiptId });
        setBrowserOpen(false);
        setBrowserContext(null);
        setAppStoreCheckoutCompletion((value) => value + 1);
        setAppStoreOpen(true);
        void apiClient.post('/api/internal-browser', { action: 'stop' }).catch(() => null);
      })().catch(() => {
        appStoreCheckoutPendingRef.current = true;
      });
      return;
    }

    if (whopPurchaseRestore.consumeSnapshot(snapshot)) return;

    updateBrowserContextFromSnapshot(snapshot);
  }, [updateBrowserContextFromSnapshot, whopPurchaseRestore.consumeSnapshot]);

  const finishAppStoreCheckoutRefresh = useCallback(() => {
    setAppStoreCheckoutCompletion(0);
  }, []);

  useEffect(() => {
    computerMacroContextRef.current = computerMacroContext;
  }, [computerMacroContext]);

  const attachComputerMacroContext = useCallback((recording: ActionMacroRecording) => {
    setComputerMacroContext(computerMacroAttachmentFromRecording(recording));
  }, []);

  const clearComputerMacroContext = useCallback(() => {
    setComputerMacroContext(null);
  }, []);

  const prepareBrowserContextForSend = useCallback(async (
    key: string,
    text: string,
    options: { spoken?: boolean } = {},
  ) => {
    const context = await attachBrowserContextToPrompt(text, options);
    if (
      context.contextMemory &&
      browserContextDedupeKey(context.contextMemory) === browserContextMemoryByKeyRef.current.get(key)
    ) {
      return {
        ...context,
        browserMemory: context.actionMacroMemory,
        contextMemory: undefined,
        withheldContextMemory: context.contextMemory,
        attached: false,
      };
    }
    return context;
  }, []);

  const noteBrowserMemorySent = useCallback((key: string, context: BrowserPromptContext) => {
    if (context.contextMemory && context.browserMemory?.includes(context.contextMemory)) {
      browserContextMemoryByKeyRef.current.set(key, browserContextDedupeKey(context.contextMemory));
    }
  }, []);

  const clearBrowserContext = useCallback(async () => {
    try {
      const data = await apiClient.post<BrowserSnapshot & { error?: string }>('/api/internal-browser', {
        action: 'clear-context', workspaceOwner: currentBrowserWorkspaceOwner(),
      });
      if (!data.error) updateBrowserContextFromSnapshot(data);
      else setBrowserContext(null);
    } catch {
      setBrowserContext(null);
    }
  }, [updateBrowserContextFromSnapshot]);

  const openUrlInInternalBrowser = useCallback(async (url: string) => {
    setBrowserOpen(true);
    const data = await apiClient.post<BrowserSnapshot & { error?: string }>('/api/internal-browser', {
      action: 'navigate', url, workspaceOwner: currentBrowserWorkspaceOwner(),
    });
    if (data.error) throw new Error(data.error || 'Could not open internal browser');
    updateBrowserContextFromSnapshot(data);
  }, [updateBrowserContextFromSnapshot]);

  const openGoogleConsentInInternalBrowser = useCallback(async (url: string) => {
    const target = new URL(url);
    if (target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth'
      || target.username || target.password) throw new Error('google_consent_unavailable');
    setShowSettings(false);
    await openUrlInInternalBrowser(target.href);
  }, [openUrlInInternalBrowser]);

  useEffect(() => {
    const open = (event: Event) => {
      const url = (event as CustomEvent<{ url?: unknown }>).detail?.url;
      if (typeof url === 'string') void openGoogleConsentInInternalBrowser(url);
    };
    window.addEventListener('cortex:google-consent-open', open);
    // Google setup started from the Accountant window opens its consent here.
    const unsubscribeAccountant = window.claudeSessions?.accountant?.onGoogleConsent?.((url) => {
      void openGoogleConsentInInternalBrowser(url);
    });
    // The Google setup tool runs on a browser tab: bring the dock forward.
    const unsubscribeReveal = window.claudeSessions?.internalBrowser?.onReveal?.(() => {
      setShowSettings(false);
      revealBrowser();
    });
    // "Open in Cortex" on an Accountant company reuses the open-session path
    // and reveals the conversation under the Auto-reply sidebar tab.
    const unsubscribeAccountantSession = window.claudeSessions?.accountant?.onOpenSession?.((identity) => {
      if (!identity || typeof identity !== 'object') return;
      window.dispatchEvent(new CustomEvent('cortex:open-session', { detail: { ...identity, pendingKind: 'autoreply' } }));
    });
    return () => {
      window.removeEventListener('cortex:google-consent-open', open);
      unsubscribeAccountant?.();
      unsubscribeReveal?.();
      unsubscribeAccountantSession?.();
    };
  }, [openGoogleConsentInInternalBrowser, revealBrowser]);

  const startVoiceTtsAutoKeySetup = useCallback(async (provider: VoiceTtsKeyProvider) => {
    const wasBrowserOpen = browserOpen;
    setBrowserOpen(true);
    try {
      const data = await apiClient.post<BrowserSnapshot & { error?: string }>('/api/internal-browser', {
        action: 'setup-voice-api-key', provider, workspaceOwner: currentBrowserWorkspaceOwner(),
      });
      if (data.error) throw new Error(data.error || 'Could not start API-key setup in Cortex Browser');
      updateBrowserContextFromSnapshot(data);
    } catch (error) {
      setBrowserOpen(wasBrowserOpen);
      throw error;
    }
  }, [browserOpen, updateBrowserContextFromSnapshot]);

  // Builder's GitHub token setup runs in Cortex Browser. The native browser view
  // would sit behind the Builder overlay, so the overlay steps aside until the
  // token is captured (BuilderApp reopens it through onShowBuilder).
  const startBuilderGithubPatSetup = useCallback(async () => {
    const wasBrowserOpen = browserOpen;
    setBuilderOpen(false);
    setBrowserOpen(true);
    try {
      const data = await apiClient.post<BrowserSnapshot & { error?: string }>('/api/internal-browser', {
        action: 'setup-github-pat', workspaceOwner: currentBrowserWorkspaceOwner(),
      });
      if (data.error) throw new Error(data.error || 'Could not start GitHub token setup in Cortex Browser');
      updateBrowserContextFromSnapshot(data);
    } catch (error) {
      setBrowserOpen(wasBrowserOpen);
      setBuilderOpen(true);
      throw error;
    }
  }, [browserOpen, updateBrowserContextFromSnapshot]);

  const openUrlFromAppStore = useCallback(async (url: string) => {
    // Release the drawer's native-view occlusion before navigation can stall.
    const startsRestore = isWhopLicenseRecoveryStartUrl(url);
    setAppStoreOpen(false);
    try {
      if (startsRestore) await whopPurchaseRestore.begin();
      else await openUrlInInternalBrowser(url);
    } catch (error) {
      if (startsRestore) {
        whopPurchaseRestore.cancel();
        setAppStoreOpen(true);
      }
      throw error;
    }
  }, [openUrlInInternalBrowser, whopPurchaseRestore.begin, whopPurchaseRestore.cancel]);

  // Keep provider login actions source-bound. A stale or malformed actionUrl
  // must never send the Gemini/Antigravity flow to Grok (or vice versa).
  const openWebConversationLogin = useCallback(async (source: 'gemini' | 'grok-web', url: string) => {
    const fallback = source === 'gemini' ? 'https://gemini.google.com/app' : 'https://grok.com/';
    let target = fallback;
    try {
      const candidate = new URL(url);
      const hostname = candidate.hostname.toLowerCase();
      const allowed = source === 'gemini'
        ? (hostname === 'gemini.google.com' || hostname === 'accounts.google.com')
        : (hostname === 'grok.com' || hostname.endsWith('.grok.com'));
      if (candidate.protocol === 'https:' && allowed) target = candidate.toString();
    } catch {
      // Use the source-specific fallback below.
    }
    await openUrlInInternalBrowser(target);
  }, [openUrlInInternalBrowser]);

  const closeInternalBrowser = useCallback(async () => {
    setBrowserOpen(false);
    setBrowserContext(null);
    await apiClient.post('/api/internal-browser', {
      action: 'stop', workspaceOwner: currentBrowserWorkspaceOwner(),
    }).catch(() => null);
  }, []);

  const startBrowserDockResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);

    const startX = event.clientX;
    const startWidth = browserDockWidth;
    const workspace = workspaceRef.current;
    const workspaceWidth = workspace?.getBoundingClientRect().width || window.innerWidth;
    const maxWidth = clampNumber(
      workspaceWidth - WORKSPACE_MAIN_MIN_WIDTH - WORKSPACE_BROWSER_RESIZER_WIDTH,
      BROWSER_DOCK_MIN_WIDTH,
      BROWSER_DOCK_MAX_WIDTH,
    );

    document.body.classList.add('resizing-browser-dock');

    const onMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const delta = moveEvent.clientX - startX;
      setBrowserDockWidth(clampNumber(startWidth - delta, BROWSER_DOCK_MIN_WIDTH, maxWidth));
    };

    const onDone = () => {
      document.body.classList.remove('resizing-browser-dock');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onDone);
      window.removeEventListener('pointercancel', onDone);
      setBrowserDockWidth((width) => {
        const next = clampNumber(width, BROWSER_DOCK_MIN_WIDTH, maxWidth);
        saveStoredNumber(BROWSER_DOCK_WIDTH_STORAGE_KEY, next);
        return next;
      });
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onDone, { once: true });
    window.addEventListener('pointercancel', onDone, { once: true });
  }, [browserDockWidth]);

  const sidebarMaxWidth = useCallback(() => {
    const availableWidth = document.body.getBoundingClientRect().width || window.innerWidth;
    const browserWidth = browserOpen || simulatorOpen || sessionSideChatOpen ? browserDockWidth + WORKSPACE_BROWSER_RESIZER_WIDTH : 0;
    return clampNumber(
      availableWidth - WORKSPACE_MAIN_MIN_WIDTH - browserWidth - SIDEBAR_RESIZER_WIDTH,
      SIDEBAR_MIN_WIDTH,
      SIDEBAR_MAX_WIDTH,
    );
  }, [browserDockWidth, browserOpen, simulatorOpen, sessionSideChatOpen]);

  useEffect(() => {
    if (!viewHydrated) return;
    const clampSidebarWidth = () => {
      setSidebarWidth((width) => {
        const next = clampNumber(width, SIDEBAR_MIN_WIDTH, sidebarMaxWidth());
        if (next !== width) saveStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, next);
        return next;
      });
    };
    clampSidebarWidth();
    window.addEventListener('resize', clampSidebarWidth);
    return () => window.removeEventListener('resize', clampSidebarWidth);
  }, [sidebarMaxWidth, viewHydrated]);

  const startSidebarResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);

    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = sidebarMaxWidth();
    document.body.classList.add('resizing-sidebar');

    const onMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const delta = moveEvent.clientX - startX;
      setSidebarWidth(clampNumber(startWidth + delta, SIDEBAR_MIN_WIDTH, maxWidth));
    };

    const onDone = () => {
      document.body.classList.remove('resizing-sidebar');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onDone);
      window.removeEventListener('pointercancel', onDone);
      setSidebarWidth((width) => {
        const next = clampNumber(width, SIDEBAR_MIN_WIDTH, sidebarMaxWidth());
        saveStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, next);
        return next;
      });
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onDone, { once: true });
    window.addEventListener('pointercancel', onDone, { once: true });
  }, [sidebarMaxWidth, sidebarWidth]);

  const startTerminalResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);

    const startY = event.clientY;
    const startHeight = terminalHeight;
    const workbenchHeight = workbenchRef.current?.getBoundingClientRect().height || window.innerHeight;
    const requiredWorkspaceHeight = TERMINAL_WORKSPACE_MIN_HEIGHT
      + (reviewOpen ? CHANGE_REVIEW_WORKSPACE_ALLOWANCE : 0);
    const maxHeight = clampNumber(
      workbenchHeight - requiredWorkspaceHeight,
      TERMINAL_MIN_HEIGHT,
      Math.max(TERMINAL_MIN_HEIGHT, workbenchHeight - 80),
    );

    document.body.classList.add('resizing-terminal');

    const onMove = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const delta = startY - moveEvent.clientY;
      setTerminalHeight(clampNumber(startHeight + delta, TERMINAL_MIN_HEIGHT, maxHeight));
    };

    const onDone = () => {
      document.body.classList.remove('resizing-terminal');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onDone);
      window.removeEventListener('pointercancel', onDone);
      setTerminalHeight((height) => {
        const next = clampNumber(height, TERMINAL_MIN_HEIGHT, maxHeight);
        saveStoredNumber(TERMINAL_HEIGHT_STORAGE_KEY, next);
        return next;
      });
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onDone, { once: true });
    window.addEventListener('pointercancel', onDone, { once: true });
  }, [reviewOpen, terminalHeight]);

  // A persisted terminal height may already be large when Change Review opens.
  // Re-clamp it immediately so the review panel cannot collapse the chat stage
  // that owns provider side-chat controls.
  useEffect(() => {
    if (!terminalOpen || !reviewOpen) return;
    const workbenchHeight = workbenchRef.current?.getBoundingClientRect().height || window.innerHeight;
    const requiredWorkspaceHeight = TERMINAL_WORKSPACE_MIN_HEIGHT + CHANGE_REVIEW_WORKSPACE_ALLOWANCE;
    const maxHeight = clampNumber(
      workbenchHeight - requiredWorkspaceHeight,
      TERMINAL_MIN_HEIGHT,
      Math.max(TERMINAL_MIN_HEIGHT, workbenchHeight - 80),
    );
    setTerminalHeight((height) => Math.min(height, maxHeight));
  }, [reviewOpen, terminalOpen]);

  useEffect(() => {
    const selectionVersions = { ...agentModelSelectionVersionRef.current };
    apiClient.fetch('/api/settings')
      .then((r) => r.json())
      .then((s) => {
        if (!defaultProviderAppliedRef.current && isProvider(s.defaultProvider)) {
          defaultProviderAppliedRef.current = true;
          setProvider(s.defaultProvider);
        }
        setGlobalPermissionMode(normalizePermissionMode(s.permissionMode));
        setAutoUpdateEnabled(s.autoUpdateEnabled === true);
        const savedFontScale = normalizeFontScale(s.fontScale);
        setFontScale(savedFontScale);
        const models = PROVIDERS.reduce((out, item) => {
          out[item] = normalizeAgentModel(item, s.agentModelByProvider?.[item], agentModelOptionsByProvider[item]);
          return out;
        }, {} as Record<Provider, string>);
        setAgentModelByProvider((previous) => PROVIDERS.reduce((out, item) => {
          out[item] = agentModelSelectionVersionRef.current[item] === selectionVersions[item]
            ? models[item]
            : previous[item];
          return out;
        }, {} as Record<Provider, string>));
        setAgentReasoningByProvider((previous) => PROVIDERS.reduce((out, item) => {
          out[item] = agentModelSelectionVersionRef.current[item] === selectionVersions[item]
            ? normalizeReasoning(item, models[item], s.agentReasoningByProvider?.[item], agentModelOptionsByProvider[item])
            : previous[item];
          return out;
        }, {} as Record<Provider, ReasoningLevel>));
        setAgentFastModeByProvider((previous) => PROVIDERS.reduce((out, item) => {
          out[item] = agentModelSelectionVersionRef.current[item] === selectionVersions[item]
            ? (item === 'claude' || item === 'codex') && s.agentFastModeByProvider?.[item] === true
            : previous[item];
          return out;
        }, {} as Record<Provider, boolean>));
      })
      .catch(() => { });
  }, [agentModelOptionsByProvider]);

  const refreshAgentModels = useCallback(async (targetProvider: Provider) => {
    if (agentConfigSavePendingRef.current[targetProvider]) return;
    const selectionVersion = agentModelSelectionVersionRef.current[targetProvider];
    const res = await apiClient.fetch(`/api/agent-models?provider=${targetProvider}`, targetProvider === 'meta'
      ? { headers: { 'x-cortex-meta-model-api': '1' } }
      : undefined);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not load provider models');
    const options = sanitizeAgentModelOptions(targetProvider, data.models);
    const selectedModel = normalizeAgentModel(
      targetProvider,
      data.selectedModel ?? data.activeModel,
      options,
      typeof data.activeModel === 'string' ? data.activeModel : options[0]?.value || '',
    );
    const selectedReasoning = normalizeReasoning(
      targetProvider,
      selectedModel,
      data.selectedReasoning ?? data.activeReasoning,
      options,
    );
    if (
      agentConfigSavePendingRef.current[targetProvider]
      || agentModelSelectionVersionRef.current[targetProvider] !== selectionVersion
    ) return;
    setAgentModelOptionsByProvider((prev) => ({ ...prev, [targetProvider]: options }));
    setAgentModelByProvider((prev) => ({ ...prev, [targetProvider]: selectedModel }));
    setAgentReasoningByProvider((prev) => ({ ...prev, [targetProvider]: selectedReasoning }));
  }, []);

  const refreshMetaModelApiStatus = useCallback(async () => {
    const requestId = metaModelApiStatusRequestRef.current + 1;
    metaModelApiStatusRequestRef.current = requestId;
    setMetaModelApiStatusPhase('checking');
    setMetaModelApiStatusError(null);
    try {
      const response = await apiClient.fetch('/api/meta-model-api/status', { cache: 'no-store', headers: { 'x-cortex-meta-model-api': '1' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not check whether Meta is ready.');
      const status: MetaModelApiStatus = {
        enabled: data.enabled === true,
        configured: data.configured === true,
        mode: data.mode === 'subscription' ? 'subscription' : 'api_key',
        source: data.source === 'environment' || data.source === 'config' || data.source === 'subscription' ? data.source : 'none',
        lastValidatedAt: typeof data.lastValidatedAt === 'string' ? data.lastValidatedAt : undefined,
        lastValidatedModel: typeof data.lastValidatedModel === 'string' ? data.lastValidatedModel : undefined,
        muse: data.muse && typeof data.muse === 'object' ? data.muse : undefined,
      };
      if (metaModelApiStatusRequestRef.current === requestId) {
        setMetaModelApiStatus(status);
        setMetaModelApiStatusPhase('ready');
      }
      return status;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not check whether Meta is ready.';
      if (metaModelApiStatusRequestRef.current === requestId) {
        setMetaModelApiStatusError(message);
        setMetaModelApiStatusPhase('error');
      }
      throw cause;
    }
  }, []);

  useEffect(() => {
    refreshMetaModelApiStatus().catch(() => { });
  }, [refreshMetaModelApiStatus]);

  useProviderModelDiscovery({
    provider, catalogReady: sessionCatalogReady, activeKey,
    cliConversation: isAgentCliSource(chat.source),
    historyReady: sessionAuxiliaryReady, historyError: !!chat.error,
    refresh: refreshAgentModels,
  });

  const refreshSkills = useCallback(async (targetProvider: Provider) => {
    const res = await apiClient.fetch(`/api/skills?provider=${targetProvider}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return;
    const skills = Array.isArray(data.skills) ? (data.skills as SkillEntry[]) : [];
    setSkillsByProvider((prev) => ({ ...prev, [targetProvider]: skills }));
  }, []);

  useEffect(() => {
    refreshSkills(provider).catch(() => { });
  }, [provider, refreshSkills]);

  const setPermissionModeSetting = useCallback(async (next: PermissionMode, options?: { resetPermissions?: boolean }) => {
    const previous = permissionMode;
    permissionModeRef.current = next;
    setSavingPermissionMode(true);
    setPermissionMode(next);
    const nav = sessionNavRef.current;
    const existingSession = nav?.sendUrl ? localSessionIdsFromSendUrl(nav.sendUrl) : null;
    if (!existingSession && draftSendEnabled && isAgentCliSource(chat.source)) {
      setSavingPermissionMode(false);
      return { restartRequired: false };
    }
    try {
      const res = await apiClient.fetch(existingSession && nav?.sendUrl ? nav.sendUrl : '/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(existingSession
          ? { settings: { permissionMode: next }, resetPermissions: options?.resetPermissions === true }
          : { permissionMode: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update permission mode');
      setPermissionMode(normalizePermissionMode(data.settings?.permissionMode ?? data.permissionMode, next));
      return { restartRequired: data.realtimePermission?.restartRequired === true };
    } catch {
      permissionModeRef.current = previous;
      setPermissionMode(previous);
      return { restartRequired: false };
    } finally {
      setSavingPermissionMode(false);
    }
  }, [chat.source, draftSendEnabled, permissionMode]);

  const setGlobalPermissionModeSetting = useCallback(async (next: PermissionMode) => {
    const previous = globalPermissionMode;
    setGlobalPermissionMode(next);
    try {
      const response = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissionMode: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update default permission mode');
      setGlobalPermissionMode(normalizePermissionMode(data.permissionMode, next));
    } catch (error) {
      setGlobalPermissionMode(previous);
      throw error;
    }
  }, [globalPermissionMode]);

  const setPonytailModeSetting = useCallback(async (next: PonytailMode) => {
    const previous = ponytailMode;
    ponytailModeRef.current = next;
    setPonytailMode(next);
    const nav = sessionNavRef.current;
    const existingSession = nav?.sendUrl ? localSessionIdsFromSendUrl(nav.sendUrl) : null;
    if (!existingSession && draftSendEnabled && isAgentCliSource(chat.source)) return;
    if (!existingSession || !nav?.sendUrl) {
      ponytailModeRef.current = previous;
      setPonytailMode(previous);
      return;
    }

    setSavingPonytailMode(true);
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { ponytailMode: next } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Ponytail mode');
      const saved = normalizePonytailMode(data.settings?.ponytailMode);
      ponytailModeRef.current = saved;
      setPonytailMode(saved);
    } catch {
      ponytailModeRef.current = previous;
      setPonytailMode(previous);
    } finally {
      setSavingPonytailMode(false);
    }
  }, [chat.source, draftSendEnabled, ponytailMode]);

  const voiceDraftIdRef = useRef<string | null>(null);
  const computerRequestRef = useRef(0);
  const computerPreferenceRef = useComputerControlPreference(setComputerControlEnabled);
  const setComputerControlSetting = useCallback(async (next: boolean): Promise<boolean> => {
    const owner = activeKeyRef.current;
    const navUrl = sessionNavRef.current?.sendUrl;
    const request = ++computerRequestRef.current;
    const draft = draftSendEnabled && isAgentCliSource(chat.source);
    const draftId = draft && owner?.startsWith('draft:') ? voiceDraftIdRef.current : null;
    // Computer control is app-wide, so it saves even before a session exists.
    const sessionUrl = draftId
      // The key names the engine; `chat.source` is only the sidebar tab ('local'
      // for every CLI), which would save the opt-in under the Local LLM engine.
      ? `/api/session/draft/${encodeURIComponent(draftId)}?provider=${cliProviderForKey(owner)}`
      : navUrl && localSessionIdsFromSendUrl(navUrl) ? navUrl : null;

    const current = () => request === computerRequestRef.current && owner === activeKeyRef.current;
    setSavingComputerControl(true);
    try {
      const res = await apiClient.fetch(sessionUrl || '/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sessionUrl ? { settings: { computerControl: next } } : { computerControl: next }),
      });
      const data = await res.json().catch(() => ({}));
      const saved = sessionUrl ? data.settings?.computerControl : data.computerControl;
      if (res.ok && saved === next) computerPreferenceRef.current = next;
      if (!current()) return false;
      if (!res.ok || saved !== next) {
        throw new Error(data.error || 'Could not update computer control');
      }
      setComputerControlEnabled(next);
      return true;
    } catch (error) {
      if (current()) window.alert(error instanceof Error ? error.message : 'Could not update computer control');
      return false;
    } finally {
      if (request === computerRequestRef.current) setSavingComputerControl(false);
    }
  }, [chat.source, draftSendEnabled]);

  const setObsidianSetting = useCallback(async (next: boolean) => {
    const nav = sessionNavRef.current;
    if (!nav?.sendUrl || !localSessionIdsFromSendUrl(nav.sendUrl)) {
      if (draftSendEnabled && chat.source === 'local') setObsidianEnabled(next);
      return;
    }

    const previous = obsidianEnabled;
    setSavingObsidian(true);
    setObsidianEnabled(next);
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { obsidian: next } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Obsidian access');
      setObsidianEnabled(data.settings?.obsidian === true);
    } catch {
      setObsidianEnabled(previous);
    } finally {
      setSavingObsidian(false);
    }
  }, [chat.source, obsidianEnabled, draftSendEnabled]);

  const setCapforgeSetting = useCallback(async (next: boolean) => {
    if (next && capforgeAvailable !== true) return;
    const nav = sessionNavRef.current;
    if (!nav?.sendUrl || !localSessionIdsFromSendUrl(nav.sendUrl)) {
      if (draftSendEnabled && isAgentCliSource(chat.source)) setCapforgeEnabled(next);
      return;
    }

    const previous = capforgeEnabled;
    setSavingCapforge(true);
    setCapforgeEnabled(next);
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { capforge: next } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update CapForge access');
      setCapforgeEnabled(data.settings?.capforge === true);
    } catch {
      setCapforgeEnabled(previous);
    } finally {
      setSavingCapforge(false);
    }
  }, [capforgeAvailable, capforgeEnabled, chat.source, draftSendEnabled]);

  const setReaSetting = useCallback(async (next: boolean) => {
    const nav = sessionNavRef.current;
    if (!nav?.sendUrl || !localSessionIdsFromSendUrl(nav.sendUrl)) {
      if (draftSendEnabled && isAgentCliSource(chat.source)) setReaEnabled(next);
      return;
    }

    const previous = reaEnabled;
    setSavingRea(true);
    setReaEnabled(next);
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { rea: next } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update REA access');
      setReaEnabled(data.settings?.rea === true);
    } catch {
      setReaEnabled(previous);
    } finally {
      setSavingRea(false);
    }
  }, [chat.source, draftSendEnabled, reaEnabled]);

  const setChromeDevToolsTargetSetting = useCallback(async (next: ChromeDevToolsTarget) => {
    const nav = sessionNavRef.current;
    if (!nav?.sendUrl || !localSessionIdsFromSendUrl(nav.sendUrl)) {
      if (draftSendEnabled && isAgentCliSource(chat.source)) setChromeDevToolsTarget(next);
      return;
    }
    const previous = chromeDevToolsTarget;
    setSavingChromeDevToolsTarget(true);
    setChromeDevToolsTarget(next);
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { chromeDevToolsTarget: next } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Chrome DevTools target');
      setChromeDevToolsTarget(normalizeChromeDevToolsTarget(data.settings?.chromeDevToolsTarget));
    } catch {
      setChromeDevToolsTarget(previous);
    } finally {
      setSavingChromeDevToolsTarget(false);
    }
  }, [chat.source, chromeDevToolsTarget, draftSendEnabled]);

  const updateVoiceSessionSettings = useCallback(async (patch: {
    voiceMode?: VoiceModePreference;
    voiceName?: string | null;
    voiceFilter?: VoiceFilterPreset;
    voicePersona?: RealtimePersonaId;
  }) => {
    const nav = sessionNavRef.current;
    if (!nav?.sendUrl || !localSessionIdsFromSendUrl(nav.sendUrl)) {
      throw new Error('Open an existing local session before changing its voice settings.');
    }
    const previous = { voiceMode, voiceName, voiceFilter, voicePersona };
    if (patch.voiceMode !== undefined) setVoiceMode(patch.voiceMode);
    if (patch.voiceName !== undefined) setVoiceName(patch.voiceName);
    if (patch.voiceFilter !== undefined) setVoiceFilter(patch.voiceFilter);
    // Personality owns the active call's audible filter. Commit it only after
    // the server confirms the speech session accepted the matching prompt, so
    // the model and renderer cannot briefly settle on different personalities.
    try {
      const res = await apiClient.fetch(nav.sendUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update voice settings');
      setVoiceMode(normalizeVoiceModePreference(data.settings?.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE));
      setVoiceName(typeof data.settings?.voiceName === 'string' ? data.settings.voiceName : null);
      setVoiceFilter(normalizeVoiceFilterPreset(data.settings?.voiceFilter, DEFAULT_VOICE_FILTER_PRESET));
      setVoicePersona(normalizeRealtimePersona(data.settings?.voicePersona));
    } catch (error) {
      setVoiceMode(previous.voiceMode);
      setVoiceName(previous.voiceName);
      setVoiceFilter(previous.voiceFilter);
      setVoicePersona(previous.voicePersona);
      throw error;
    }
  }, [voiceFilter, voiceMode, voiceName, voicePersona]);

  const updateDefaultVoiceSettings = useCallback(async (patch: {
    voiceMode?: VoiceModePreference;
    voiceName?: string | null;
    voiceFilter?: VoiceFilterPreset;
    voicePersona?: RealtimePersonaId;
  }) => {
    if (patch.voicePersona === undefined) return;
    const previous = defaultVoicePersona;
    setDefaultVoicePersona(patch.voicePersona);
    try {
      const response = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultRealtimeVoicePersona: patch.voicePersona }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update the default voice personality');
      setDefaultVoicePersona(normalizeRealtimePersona(data.defaultRealtimeVoicePersona));
    } catch (error) {
      setDefaultVoicePersona(previous);
      throw error;
    }
  }, [defaultVoicePersona]);

  const announceVoiceApproval = useCallback((approval: VoiceEligibleApproval, language: string) => {
    // Destructive requests still reject one-step "confirm", but may enter the
    // explicit two-step Approve all challenge or be denied by voice.
    const acceptsVoiceReply = true;
    const voicePrompt: PendingVoiceApproval = {
      ...approval,
      language,
      ready: false,
      acceptsVoiceReply,
    };
    setVoiceApproval(voicePrompt);
    void voicePlayback.announce(voiceApprovalPrompt(approval, language), language).finally(() => {
      setVoiceApproval((current) => current?.id === approval.id ? { ...current, ready: acceptsVoiceReply } : current);
    });
    // Never default a silent approval to allow or deny. After 20 seconds we
    // park it as a visual card and make the state explicit to a hands-free user.
    window.setTimeout(() => {
      setVoiceApproval((current) => {
        if (current?.id !== approval.id) return current;
        void voicePlayback.announce(
          'Spoken approval timed out. Review the approval card on screen.',
          language,
        );
        return null;
      });
    }, 20_000);
  }, []);

  const receiveRealtimeVoiceApproval = useCallback((approval: Omit<VoiceEligibleApproval, 'url'> | null) => {
    if (!approval) {
      const approvalId = realtimeVoiceApprovalIdRef.current;
      realtimeVoiceApprovalIdRef.current = null;
      if (approvalId) {
        setPendingApproval((current) => current?.id === approvalId ? null : current);
        setVoiceApproval((current) => current?.id === approvalId ? null : current);
      }
      return;
    }
    // Approval ids live in the process-global registry, so either route can
    // resolve them. A fresh realtime voice draft has no session send URL until
    // its provider identity is adopted; use the draft route in that gap.
    const url = sessionNavRef.current?.sendUrl || '/api/session/new';
    const language = typeof navigator === 'undefined' ? 'en' : navigator.language || 'en';
    const pending: PendingApproval = { ...approval, url };
    realtimeVoiceApprovalIdRef.current = approval.id;
    setPendingApproval(pending);
    setVoiceApproval({
      ...approval,
      url,
      language,
      ready: true,
      // Authorization is captured by the local Whisper bridge from a cloned
      // mic track; the unscored GPT transcript remains display-only.
      acceptsVoiceReply: true,
    });
  }, []);

  const updateFontScale = useCallback(async (next: number) => {
    const previous = fontScale;
    const normalized = normalizeFontScale(next);
    setFontScale(normalized);
    try {
      const res = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fontScale: normalized }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update font scale');
      const savedFontScale = normalizeFontScale(data.fontScale);
      setFontScale(savedFontScale);
    } catch {
      setFontScale(previous);
    }
  }, [fontScale]);

  // The Cortex MCP changes the saved font size from outside the Settings popup.
  useEffect(() => {
    const onScale = (event: Event) => setFontScale(normalizeFontScale((event as CustomEvent).detail));
    window.addEventListener('cortex:font-scale', onScale);
    return () => window.removeEventListener('cortex:font-scale', onScale);
  }, []);

  // Apply the chosen font scale to the whole app. The UI is sized in px, so a
  // root font-size won't cascade; Chromium's `zoom` scales every surface
  // (text, controls, overlays) uniformly instead.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--font-scale', String(fontScale));
    return () => { root.style.removeProperty('--font-scale'); };
  }, [fontScale]);

  // Restore the saved theme once, on mount (kept out of the initialiser to
  // avoid a hydration mismatch).
  useEffect(() => {
    const saved = readThemePreference();
    if (saved) setTheme(saved);
    setThemeRestored(true);
  }, []);

  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(SIDE_CHAT_PREFERENCE_STORAGE_KEY) || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const restored: Partial<Record<Provider, SideChatKind>> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (!isProvider(key) || !isSideChatKind(value)) continue;
        restored[key] = value;
      }
      setSideChatByProvider(restored);
    } catch {
      // Ignore malformed local UI preferences and fall back to defaults.
    }
  }, []);

  // Apply the theme to <html> and persist the choice. Light mode is opt-in via
  // the `theme-light` class; dark is the default styling when the class is absent.
  // Waits for the restore above so the SSR default never overwrites the saved choice.
  useEffect(() => {
    if (!themeRestored) return;
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    writeThemePreference(theme);
  }, [theme, themeRestored]);

  const activeSideChat = sideChatByProvider[provider] ?? DEFAULT_SIDE_CHAT_BY_PROVIDER[provider];

  const selectSideChat = useCallback((kind: SideChatKind) => {
    setSideChatByProvider((current) => {
      const next = { ...current, [provider]: kind };
      try {
        window.localStorage.setItem(SIDE_CHAT_PREFERENCE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Persisting this renderer-only preference is best effort.
      }
      return next;
    });
    setSideChatOpen(true);
  }, [provider]);

  const openSideChatConversation = useCallback((source: UiConversationSource, id: string, name: string) => {
    selectSideChat(source);
    setSideChatOpen(true);
    const nonce = sideChatConversationRequestNonceRef.current + 1;
    sideChatConversationRequestNonceRef.current = nonce;
    setSideChatConversationRequests((current) => ({
      ...current,
      [source]: { id, name, nonce },
    }));
    setGlobalSearchOpen(false);
  }, [selectSideChat]);

  const updateAgentModelForProvider = useCallback(async (targetProvider: Provider, nextModel: string) => {
    if (agentConfigSavePendingRef.current[targetProvider]) return;
    const options = agentModelOptionsByProvider[targetProvider];
    const normalizedModel = normalizeAgentModel(targetProvider, nextModel, options);
    const previousModel = agentModelByProvider[targetProvider];
    const previousReasoning = agentReasoningByProvider[targetProvider];
    const nextReasoning = normalizeReasoning(targetProvider, normalizedModel, agentReasoningByProvider[targetProvider], options);
    const selectionVersion = agentModelSelectionVersionRef.current[targetProvider] + 1;
    agentModelSelectionVersionRef.current[targetProvider] = selectionVersion;
    agentConfigSavePendingRef.current[targetProvider] = true;

    setAgentModelByProvider((previous) => ({ ...previous, [targetProvider]: normalizedModel }));
    setAgentReasoningByProvider((previous) => ({ ...previous, [targetProvider]: nextReasoning }));
    setAgentConfigSaveByProvider((current) => ({
      ...current,
      [targetProvider]: { status: 'saving', operation: 'model' },
    }));
    try {
      const res = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentModelByProvider: { [targetProvider]: normalizedModel },
          agentReasoningByProvider: { [targetProvider]: nextReasoning },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update model');
      if (agentModelSelectionVersionRef.current[targetProvider] !== selectionVersion) return;
      const confirmedModel = normalizeAgentModel(
        targetProvider,
        data.agentModelByProvider?.[targetProvider],
        agentModelOptionsByProvider[targetProvider],
      );
      const confirmedReasoning = normalizeReasoning(
        targetProvider,
        confirmedModel,
        data.agentReasoningByProvider?.[targetProvider],
        agentModelOptionsByProvider[targetProvider],
      );
      setAgentModelByProvider((previous) => ({ ...previous, [targetProvider]: confirmedModel }));
      setAgentReasoningByProvider((previous) => ({ ...previous, [targetProvider]: confirmedReasoning }));
      setAgentConfigSaveByProvider((current) => {
        const next = { ...current };
        delete next[targetProvider];
        return next;
      });
    } catch {
      if (agentModelSelectionVersionRef.current[targetProvider] !== selectionVersion) return;
      setAgentModelByProvider((previous) => ({ ...previous, [targetProvider]: previousModel }));
      setAgentReasoningByProvider((previous) => ({ ...previous, [targetProvider]: previousReasoning }));
      setAgentConfigSaveByProvider((current) => ({
        ...current,
        [targetProvider]: {
          status: 'error',
          operation: 'model',
          message: 'Could not save the model. Your previous choice is still active.',
        },
      }));
    } finally {
      if (agentModelSelectionVersionRef.current[targetProvider] === selectionVersion) {
        agentConfigSavePendingRef.current[targetProvider] = false;
      }
    }
  }, [agentModelByProvider, agentModelOptionsByProvider, agentReasoningByProvider]);

  const updateAgentModel = useCallback(async (nextModel: string) => {
    await updateAgentModelForProvider(provider, nextModel);
  }, [provider, updateAgentModelForProvider]);

  const updateAgentReasoning = useCallback(async (nextReasoning: ReasoningLevel) => {
    if (agentConfigSavePendingRef.current[provider]) return;
    const options = agentModelOptionsByProvider[provider];
    const model = normalizeAgentModel(provider, agentModelByProvider[provider], options);
    const normalizedReasoning = normalizeReasoning(provider, model, nextReasoning, options);
    const previousReasoning = agentReasoningByProvider[provider];
    const selectionVersion = agentModelSelectionVersionRef.current[provider] + 1;
    agentModelSelectionVersionRef.current[provider] = selectionVersion;
    agentConfigSavePendingRef.current[provider] = true;

    setAgentReasoningByProvider((previous) => ({ ...previous, [provider]: normalizedReasoning }));
    setAgentConfigSaveByProvider((current) => ({
      ...current,
      [provider]: { status: 'saving', operation: 'reasoning' },
    }));
    try {
      const res = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentReasoningByProvider: { [provider]: normalizedReasoning } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update reasoning');
      if (agentModelSelectionVersionRef.current[provider] !== selectionVersion) return;
      const confirmedModel = normalizeAgentModel(provider, data.agentModelByProvider?.[provider], options);
      const confirmedReasoning = normalizeReasoning(
        provider,
        confirmedModel,
        data.agentReasoningByProvider?.[provider],
        options,
      );
      setAgentReasoningByProvider((previous) => ({ ...previous, [provider]: confirmedReasoning }));
      setAgentConfigSaveByProvider((current) => {
        const next = { ...current };
        delete next[provider];
        return next;
      });
    } catch {
      if (agentModelSelectionVersionRef.current[provider] !== selectionVersion) return;
      setAgentReasoningByProvider((previous) => ({ ...previous, [provider]: previousReasoning }));
      setAgentConfigSaveByProvider((current) => ({
        ...current,
        [provider]: {
          status: 'error',
          operation: 'reasoning',
          message: 'Could not save the reasoning level. Your previous choice is still active.',
        },
      }));
    } finally {
      if (agentModelSelectionVersionRef.current[provider] === selectionVersion) {
        agentConfigSavePendingRef.current[provider] = false;
      }
    }
  }, [agentModelByProvider, agentModelOptionsByProvider, agentReasoningByProvider, provider]);

  const updateAgentFastMode = useCallback(async (enabled: boolean) => {
    if (agentConfigSavePendingRef.current[provider]) return;
    const previousFastMode = agentFastModeByProvider[provider];
    const selectionVersion = agentModelSelectionVersionRef.current[provider] + 1;
    agentModelSelectionVersionRef.current[provider] = selectionVersion;
    agentConfigSavePendingRef.current[provider] = true;

    setAgentFastModeByProvider((previous) => ({ ...previous, [provider]: enabled }));
    setAgentConfigSaveByProvider((current) => ({
      ...current,
      [provider]: { status: 'saving', operation: 'fastMode' },
    }));
    try {
      const res = await apiClient.fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentFastModeByProvider: { [provider]: enabled } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Fast mode');
      if (agentModelSelectionVersionRef.current[provider] !== selectionVersion) return;
      setAgentFastModeByProvider((previous) => ({
        ...previous,
        [provider]: data.agentFastModeByProvider?.[provider] === true,
      }));
      setAgentConfigSaveByProvider((current) => {
        const next = { ...current };
        delete next[provider];
        return next;
      });
    } catch {
      if (agentModelSelectionVersionRef.current[provider] !== selectionVersion) return;
      setAgentFastModeByProvider((previous) => ({ ...previous, [provider]: previousFastMode }));
      setAgentConfigSaveByProvider((current) => ({
        ...current,
        [provider]: { status: 'error', operation: 'fastMode' },
      }));
    } finally {
      if (agentModelSelectionVersionRef.current[provider] === selectionVersion) {
        agentConfigSavePendingRef.current[provider] = false;
      }
    }
  }, [agentFastModeByProvider, provider]);

  useEffect(() => {
    // Reopen whatever this tab had open last, unless another flow is already
    // claiming the switch (an imported continuation, a Council handoff or a
    // cross-provider fork draft all seed their own draft; opening a fork's
    // parent opens its own chat). Scheduled here, before the reset below, so
    // the automatic-draft effect declared later can be told to stand down; the
    // restore itself runs in an effect declared after it — and would otherwise
    // replace the claimed chat, sending its first turn into the remembered one.
    const remembered = lastOpenChatByProviderRef.current[provider];
    // A new chat with unsent text is where the user left this tab, even when an
    // older session is remembered. Park it on the way out, resume it on return.
    const leftKey = activeKeyRef.current;
    if (leftKey?.startsWith('draft:') && !leftKey.startsWith(`draft:${provider}:`) && isAgentCliSource(chatRef.current.source)
      && useAppStore.getState().composerDrafts[composerDraftKey(leftKey)]) {
      parkedDraftByProviderRef.current[cliProviderForKey(leftKey)] = {
        cwd: draftCwdRef.current || undefined,
        sidebarFolderId: draftSidebarFolderRef.current,
      };
    }
    const parkedDraft = parkedDraftByProviderRef.current[provider];
    delete parkedDraftByProviderRef.current[provider];
    const claimedByDraftHandoff = pendingImportedContinuationRef.current?.targetProvider === provider
      || pendingCouncilHandoffRef.current?.provider === provider
      || pendingPreparedForkRef.current?.provider === provider
      || pendingContinuationRef.current?.provider === provider
      || pendingForkParentRef.current?.provider === provider;
    const openedInThisTab = !!leftKey && leftKey.startsWith(`${provider}:`);
    if (parkedDraft && !claimedByDraftHandoff && !openedInThisTab && !pendingChatRestoreRef.current) {
      pendingDraftResumeRef.current = { ...parkedDraft, provider };
      skipAutomaticDraftProviderRef.current = provider;
    } else if (remembered && !claimedByDraftHandoff) {
      pendingChatRestoreRef.current = remembered;
      skipAutomaticDraftProviderRef.current = provider;
    }
    openChatAbortRef.current?.abort();
    openChatRequestRef.current += 1;
    // Response state belongs to the session we are leaving. A provider switch
    // aborts that session's stream via the active-key effect below, but an
    // already-stalled stream may never reach its own `finally` cleanup.
    setResponding(false);
    setStreamingReply(false);
    replaceConversationView(null, {
      ...INITIAL_CHAT,
      title: provider === 'claude'
        ? INITIAL_CHAT.title
        : provider === 'meta'
          ? ui('selectAMetaChat')
          : ui('selectAValueSession', { value: providerLabel(provider) }),
    });
    replaceSessionNav(null);
    setReloadConfig(null);
    setChatReviewSummary(null);
    setDraftSendEnabled(false);
    setPonytailMode(DEFAULT_PONYTAIL_MODE);
    setComputerControlEnabled(computerPreferenceRef.current);
    adoptComputerBackend(null);
    setObsidianEnabled(false);
    setCapforgeEnabled(false);
    setReaEnabled(false);
    setBuilderEnabled(false);
    pointerContextSetting.reset();
    setChromeDevToolsTarget('isolated');
    setVoiceMode(DEFAULT_VOICE_MODE_PREFERENCE);
    setVoiceName(null);
    setVoiceFilter(DEFAULT_VOICE_FILTER_PRESET);
    draftSendRef.current = null;
    setClaudeCliLoginRequired(false);
    setCodexCliLoginRequired(false);
    setProviderApiKeyAttention(null);
    setAntigravityCliLoginRequired(false);
    setAntigravityCliStatus(null);
    setGrokCliLoginRequired(false);
    setGrokCliStatus(null);
    setKimiCliLoginRequired(false);
    setKimiCliStatus(null);
  }, [ui, provider, replaceConversationView, replaceSessionNav]);

  // Drops remembered conversations that no longer exist, so a later tab switch
  // does not try to reopen a deleted session.
  const forgetRememberedChats = useCallback((matches: (key: string) => boolean) => {
    const remembered = lastOpenChatByProviderRef.current;
    for (const rememberedProvider of Object.keys(remembered) as Provider[]) {
      if (matches(remembered[rememberedProvider]!.key)) delete remembered[rememberedProvider];
    }
    useAppStore.getState().clearComposerDrafts(matches);
    if (pendingChatRestoreRef.current && matches(pendingChatRestoreRef.current.key)) {
      pendingChatRestoreRef.current = null;
    }
  }, []);

  // Called after a sidebar session is deleted via its right-click menu: drops
  // the deleted session from the list immediately (rather than nulling the
  // whole list and waiting on a refetch, which visibly flashes "Loading…"),
  // then triggers a background refresh to reconcile. If the deleted session
  // was the one open in the chat view, resets it back to the empty state.
  const handleSessionDeleted = useCallback((key: string, slug: string, sessionId: string) => {
    clearSubagentClientCaches({ revalidateMounted: true });
    void cleanupSessionWorkbenchOwner(`session:${provider}:${sessionId}`);
    // A deleted durable session can no longer recover its simulator attachment.
    // Release the in-memory slot immediately. Electron shuts down only a device
    // it booted itself; a simulator that was already running remains untouched.
    void window.claudeSessions?.iosSimulator
      ?.release?.(mobileEmulatorSessionOwner(provider, sessionId))
      .catch(() => undefined);
    void window.claudeSessions?.androidEmulator
      ?.release?.(mobileEmulatorSessionOwner(provider, sessionId))
      .catch(() => undefined);
    forgetRememberedChats((remembered) => remembered === key);
    removeCatalogSession(slug, sessionId);
    setProjectsRefreshNonce((value) => value + 1);
    if (activeKeyRef.current === key) {
      replaceConversationView(null, {
        ...INITIAL_CHAT,
        title: provider === 'claude' ? INITIAL_CHAT.title : provider === 'meta' ? ui('selectAMetaChat') : ui('selectAValueSession', { value: providerLabel(provider) }),
      });
      replaceSessionNav(null);
      setReloadConfig(null);
      setChatReviewSummary(null);
    }
  }, [ui, forgetRememberedChats, provider, removeCatalogSession, replaceConversationView, replaceSessionNav]);

  const handleProjectDirectoryDeleted = useCallback((
    slug: string,
    source: Source,
    deletedSessionIds?: readonly string[],
    projectRemoved = true,
  ) => {
    clearSubagentClientCaches({ revalidateMounted: true });
    const removed = projects?.find((project) => project.slug === slug);
    const sessionIds = deletedSessionIds ?? (projectRemoved ? removed?.sessions.map((session) => session.sessionId) ?? [] : []);
    for (const sessionId of sessionIds) {
      void cleanupSessionWorkbenchOwner(`session:${provider}:${sessionId}`);
      void window.claudeSessions?.iosSimulator
        ?.release?.(mobileEmulatorSessionOwner(provider, sessionId))
        .catch(() => undefined);
      void window.claudeSessions?.androidEmulator
        ?.release?.(mobileEmulatorSessionOwner(provider, sessionId))
        .catch(() => undefined);
    }
    const projectPrefix = `${provider}:${source}:${slug}:`;
    const deletedKeys = new Set(sessionIds.map((sessionId) => `${projectPrefix}${sessionId}`));
    forgetRememberedChats((remembered) => projectRemoved
      ? remembered.startsWith(projectPrefix)
      : deletedKeys.has(remembered));
    if (projectRemoved) removeCatalogProject(slug);
    else for (const sessionId of sessionIds) removeCatalogSession(slug, sessionId);
    setProjectsRefreshNonce((value) => value + 1);
    const activeKey = activeKeyRef.current;
    if (activeKey && (projectRemoved ? activeKey.startsWith(projectPrefix) : deletedKeys.has(activeKey))) {
      replaceConversationView(null, {
        ...INITIAL_CHAT,
        title: provider === 'claude' ? INITIAL_CHAT.title : provider === 'meta' ? ui('selectAMetaChat') : ui('selectAValueSession', { value: providerLabel(provider) }),
      });
      replaceSessionNav(null);
      setReloadConfig(null);
      setChatReviewSummary(null);
    }
  }, [ui, forgetRememberedChats, projects, provider, removeCatalogProject, removeCatalogSession, replaceConversationView, replaceSessionNav]);

  const handleProjectNameChanged = useCallback((slug: string, label: string, derivedLabel: string) => {
    renameCatalogProject(slug, label, derivedLabel);
  }, [renameCatalogProject]);

  const handleSessionNameChanged = useCallback((key: string, slug: string, sessionId: string, title: string, derivedTitle: string, saved = false) => {
    renameCatalogSession(slug, sessionId, title, derivedTitle);
    // Once stored, the user's name replaces any title skeleton or generated-title overlay.
    if (saved) forgetPendingGeneratedTitle(sessionId);
    const owner = activeViewOwnerRef.current;
    if (owner.key === key) setChatForOwner(owner, (current) => ({ ...current, title }));
  }, [forgetPendingGeneratedTitle, renameCatalogSession, setChatForOwner]);

  useEffect(() => {
    setSideChatOpen(false);
  }, [provider, tab]);

  // Load App Store install state once on open. Exposed as a callback so the
  // store panel can refresh it immediately after an install/uninstall.
  const refreshInstalledProducts = useCallback(() => {
    return apiClient.fetch('/api/status')
      .then((r) => r.json())
      .then((d) => {
        setInstalledProducts(d.settings?.installedProducts ?? {});
        setSkoolOutreachEnabled(d.settings?.skoolOutreachEnabled === true);
        setInstalledVersions(d.installedVersions ?? {});
        setCapforgeAvailable(d.capforgeAvailable === true);
      })
      .catch(() => { });
  }, []);

  useEffect(() => { refreshInstalledProducts(); }, [refreshInstalledProducts]);
  // An agent can install/remove apps through the Cortex MCP without this window knowing.
  useInstalledProductsSync(refreshInstalledProducts);

  useEffect(() => {
    if (capforgeAvailable === false && capforgeEnabled) void setCapforgeSetting(false);
  }, [capforgeAvailable, capforgeEnabled, setCapforgeSetting]);

  // A messenger add-on must be installed to use its tab. If it isn't and that
  // tab is somehow selected, fall back to the always-present Local CLI.
  useEffect(() => {
    if (tab === 'autoreply' && !messengerInstalled) setTab('local');
  }, [tab, messengerInstalled]);

  // One tab for every messenger sidecar. Only an installed one contributes, so
  // uninstalling WhatsApp does not leave its sessions listed under Telegram's.
  const messengerProjects = projects && projects.filter((project) => (
    isWhatsAppProject(project)
    || (telegramInstalled && isTelegramProject(project))
  ));
  // Both sidecars run from their own cwd, so neither belongs in the Local list.
  const localSidebar = useMemo(() => mergePendingSessionRows(
    projects && projects.filter((p) => !isMessengerProject(p)),
    pendingSessionRows.rows,
    provider,
  ), [pendingSessionRows.rows, projects, provider]);
  const localProjects = localSidebar.projects;
  // CLI install/login state only gates local Engine sessions. Remote web
  // conversations use the signed-in Cortex Browser profile and must remain
  // usable even when the associated Antigravity/Grok (or Claude/Codex) CLI is
  // missing or logged out.
  const localCliChatOpen = isAgentCliSource(chat.source);
  const claudeCliSendBlocked = localCliChatOpen && shouldCheckClaudeCliLogin && claudeCliLoginRequired;
  const shouldCheckCodexCliLogin = provider === 'codex' && tab === 'local';
  const codexCliSendBlocked = localCliChatOpen && shouldCheckCodexCliLogin && codexCliLoginRequired;
  const shouldCheckAntigravityCliLogin = provider === 'antigravity' && tab === 'local';
  const antigravityCliMissing = localCliChatOpen && shouldCheckAntigravityCliLogin && antigravityCliStatus?.installed === false;
  const antigravityCliNeedsLogin = localCliChatOpen && shouldCheckAntigravityCliLogin && antigravityCliStatus?.installed !== false && antigravityCliLoginRequired;
  const antigravityCliSendBlocked = antigravityCliMissing || antigravityCliNeedsLogin;
  const shouldCheckGrokCliLogin = provider === 'grok' && tab === 'local';
  const grokCliMissing = localCliChatOpen && shouldCheckGrokCliLogin && grokCliStatus?.installed === false;
  const grokCliNeedsLogin = localCliChatOpen && shouldCheckGrokCliLogin && grokCliStatus?.installed !== false && grokCliLoginRequired;
  const grokCliSendBlocked = grokCliMissing || grokCliNeedsLogin;
  const shouldCheckKimiCliLogin = provider === 'kimi' && tab === 'local';
  const kimiCliMissing = localCliChatOpen && shouldCheckKimiCliLogin && kimiCliStatus?.installed === false;
  const kimiCliNeedsLogin = localCliChatOpen && shouldCheckKimiCliLogin && kimiCliStatus?.installed !== false && kimiCliLoginRequired;
  const kimiCliSendBlocked = kimiCliMissing || kimiCliNeedsLogin;
  const shouldCheckLocalLlm = provider === 'local' && (tab === 'local' || tab === 'autoreply');


  const refreshCodexCliLoginStatus = useCallback(async () => {
    if (!shouldCheckCodexCliLogin) return;
    setCheckingCodexCliLogin(true);
    try {
      const res = await apiClient.fetch('/api/codex-cli/status');
      const data = await res.json().catch(() => ({}));
      setCodexCliLoginRequired(!res.ok || data.loggedIn !== true);
    } catch {
      setCodexCliLoginRequired(true);
    } finally {
      setCheckingCodexCliLogin(false);
    }
  }, [provider, shouldCheckCodexCliLogin, tab]);

  const refreshAntigravityCliLoginStatus = useCallback(async () => {
    if (!shouldCheckAntigravityCliLogin) return;
    setCheckingAntigravityCliLogin(true);
    try {
      const res = await apiClient.fetch('/api/antigravity-cli/status');
      const data = await res.json().catch(() => ({}));
      const nextStatus: AntigravityCliStatus = {
        loggedIn: data.loggedIn === true,
        installed: data.installed !== false,
        error: typeof data.error === 'string' ? data.error : undefined,
      };
      setAntigravityCliStatus(nextStatus);
      setAntigravityCliLoginRequired(nextStatus.installed && nextStatus.loggedIn !== true);
    } catch {
      setAntigravityCliStatus({
        loggedIn: false,
        installed: true,
        error: 'Could not check Antigravity CLI status',
      });
      setAntigravityCliLoginRequired(true);
    } finally {
      setCheckingAntigravityCliLogin(false);
    }
  }, [provider, shouldCheckAntigravityCliLogin, tab]);

  const refreshGrokCliLoginStatus = useCallback(async () => {
    if (!shouldCheckGrokCliLogin) return;
    setCheckingGrokCliLogin(true);
    try {
      const res = await apiClient.fetch('/api/grok-cli/status');
      const data = await res.json().catch(() => ({}));
      const nextStatus: GrokCliStatus = {
        loggedIn: data.loggedIn === true,
        installed: data.installed !== false,
        error: typeof data.error === 'string' ? data.error : undefined,
      };
      setGrokCliStatus(nextStatus);
      setGrokCliLoginRequired(nextStatus.installed && nextStatus.loggedIn !== true);
    } catch {
      setGrokCliStatus({ loggedIn: false, installed: true, error: 'Could not check Grok Build CLI status' });
      setGrokCliLoginRequired(true);
    } finally {
      setCheckingGrokCliLogin(false);
    }
  }, [provider, shouldCheckGrokCliLogin, tab]);

  const refreshKimiCliLoginStatus = useCallback(async () => {
    if (!shouldCheckKimiCliLogin) return;
    setCheckingKimiCliLogin(true);
    try {
      const res = await apiClient.fetch('/api/kimi-cli/status');
      const data = await res.json().catch(() => ({}));
      const nextStatus: KimiCliStatus = {
        loggedIn: data.loggedIn === true,
        installed: data.installed !== false,
        error: typeof data.error === 'string' ? data.error : undefined,
        purchaseRequired: data.purchaseRequired === true,
      };
      setKimiCliStatus(nextStatus);
      setKimiCliLoginRequired(nextStatus.installed && nextStatus.loggedIn !== true);
    } catch {
      setKimiCliStatus({ loggedIn: false, installed: true, error: 'Could not check Kimi Code CLI status' });
      setKimiCliLoginRequired(true);
    } finally {
      setCheckingKimiCliLogin(false);
    }
  }, [provider, shouldCheckKimiCliLogin, tab]);

  const refreshLocalLlmStatus = useCallback(async () => {
    if (!shouldCheckLocalLlm) return null;
    setCheckingLocalLlm(true);
    try {
      const res = await apiClient.fetch('/api/local-llm/status');
      const data = await res.json().catch(() => ({}));
      setLocalLlmStatus(data);
      const configuredBase = typeof data.settings?.baseUrl === 'string' ? data.settings.baseUrl : '';
      const readyRuntimeBase = Array.isArray(data.runtimes)
        ? data.runtimes.find((runtime: LocalRuntimeDiscovery) => runtime.reachable && runtime.baseUrl)?.baseUrl || ''
        : '';
      const detectedBase = Array.isArray(data.detected) && typeof data.detected[0]?.baseUrl === 'string'
        ? data.detected[0].baseUrl
        : '';
      setLocalSetupBaseUrl((current) => current || configuredBase || readyRuntimeBase || detectedBase);
      if (data.reachable === true) {
        refreshAgentModels('local').catch(() => { });
      } else {
        clearLocalAgentModelState();
      }
      return data as LocalLlmStatus;
    } catch {
      const fallback: LocalLlmStatus = {
        configured: false,
        reachable: false,
        error: 'Could not check local LLM endpoint',
      };
      setLocalLlmStatus(fallback);
      clearLocalAgentModelState();
      return fallback;
    } finally {
      setCheckingLocalLlm(false);
    }
  }, [clearLocalAgentModelState, refreshAgentModels, shouldCheckLocalLlm]);

  const configureLocalLlmEndpoint = useCallback(async (override?: {
    baseUrl?: string;
    apiKey?: string;
    runtimeId?: LocalRuntimeId;
    label?: string;
    binaryPath?: string;
    appPath?: string;
    modelDir?: string;
  }) => {
    setLocalSetupSaving(true);
    setLocalSetupError(null);
    try {
      const nextBaseUrl = override?.baseUrl || localSetupBaseUrl;
      const nextApiKey = override?.apiKey ?? localSetupApiKey;
      const res = await apiClient.fetch('/api/local-llm/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: nextBaseUrl,
          apiKey: nextApiKey,
          runtimeId: override?.runtimeId,
          label: override?.label,
          binaryPath: override?.binaryPath,
          appPath: override?.appPath,
          modelDir: override?.modelDir,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not save local endpoint');
      setLocalSetupBaseUrl(data.settings?.baseUrl || nextBaseUrl);
      await refreshLocalLlmStatus();
      await refreshAgentModels('local').catch(() => { });
    } catch (e) {
      setLocalSetupError(e instanceof Error ? e.message : 'Could not save local endpoint');
    } finally {
      setLocalSetupSaving(false);
    }
  }, [localSetupApiKey, localSetupBaseUrl, refreshAgentModels, refreshLocalLlmStatus]);

  const saveLocalLlmConfig = useCallback(async () => {
    await configureLocalLlmEndpoint();
  }, [configureLocalLlmEndpoint]);

  const useDiscoveredLocalRuntime = useCallback(async (runtime: LocalRuntimeDiscovery) => {
    if (!runtime.baseUrl) return;
    await configureLocalLlmEndpoint({
      baseUrl: runtime.baseUrl,
      runtimeId: runtime.runtimeId,
      label: runtime.label,
      binaryPath: runtime.binaryPaths?.[0],
      appPath: runtime.appPaths?.[0],
      modelDir: runtime.modelPaths?.[0],
    });
  }, [configureLocalLlmEndpoint]);

  const startDiscoveredLocalRuntime = useCallback(async (runtime: LocalRuntimeDiscovery) => {
    if (runtime.runtimeId === 'openai-compatible') {
      setLocalSetupError('Start custom OpenAI-compatible servers outside Cortex, then enter the base URL.');
      return;
    }
    setStartingLocalRuntimeId(runtime.runtimeId);
    setLocalSetupError(null);
    try {
      const res = await apiClient.fetch('/api/local-llm/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runtimeId: runtime.runtimeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 202) throw new Error(data.error || data.message || 'Could not start local runtime');
      if (data.runtime?.baseUrl) setLocalSetupBaseUrl(data.runtime.baseUrl);
      const startedRuntimeModels = Array.isArray(data.runtime?.models) ? data.runtime.models : [];
      if (data.runtime?.reachable === true) await refreshAgentModels('local').catch(() => { });
      await refreshLocalLlmStatus();
      if (data.message && (data.runtime?.reachable !== true || startedRuntimeModels.length === 0)) {
        setLocalSetupError(data.message);
      }
    } catch (e) {
      setLocalSetupError(e instanceof Error ? e.message : 'Could not start local runtime');
    } finally {
      setStartingLocalRuntimeId(null);
    }
  }, [refreshAgentModels, refreshLocalLlmStatus]);

  const installDiscoveredLocalRuntime = useCallback(async (runtime: LocalRuntimeDiscovery) => {
    const installUrl = localRuntimeInstallUrl(runtime);
    if (!installUrl) {
      await startDiscoveredLocalRuntime(runtime);
      return;
    }

    const token = Date.now();
    localInstallPollTokenRef.current = token;
    setInstallPollingLocalRuntimeId(runtime.runtimeId);
    setLocalSetupError(null);

    try {
      const res = await apiClient.fetch('/api/local-llm/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runtimeId: runtime.runtimeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.runtimes)) {
        setLocalLlmStatus((current) => ({
          ...(current || { configured: false }),
          runtimes: data.runtimes,
        }));
      }
      if (!res.ok && data.installStarted !== true) {
        if (data.fallbackUrl || installUrl) {
          await openExternalUrl(data.fallbackUrl || installUrl);
          if (data.message) setLocalSetupError(`${data.message} Opened the download page instead.`);
          localInstallPollTokenRef.current += 1;
          setInstallPollingLocalRuntimeId(null);
          return;
        } else {
          throw new Error(data.error || data.message || 'Could not start installer');
        }
      }
      if (data.message) setLocalSetupError(data.message);
    } catch (e) {
      await openExternalUrl(installUrl);
      setLocalSetupError(
        e instanceof Error
          ? `${e.message} Opened the download page instead.`
          : 'Could not start installer. Opened the download page instead.',
      );
      localInstallPollTokenRef.current += 1;
      setInstallPollingLocalRuntimeId(null);
      return;
    }

    const deadline = Date.now() + LOCAL_RUNTIME_INSTALL_POLL_DURATION_MS;
    let installDetected = false;
    let nextPostInstallStartAt = 0;
    while (Date.now() < deadline && localInstallPollTokenRef.current === token) {
      await waitMs(LOCAL_RUNTIME_INSTALL_POLL_INTERVAL_MS);
      const status = await refreshLocalLlmStatus();
      const nextRuntime = status?.runtimes?.find((item) => item.runtimeId === runtime.runtimeId);
      if (!nextRuntime) continue;
      if (nextRuntime.reachable) {
        installDetected = true;
        setLocalSetupError(null);
        await refreshAgentModels('local').catch(() => { });
        break;
      }
      if (
        nextRuntime.runtimeId === 'lmstudio'
        && (nextRuntime.installed || nextRuntime.running || nextRuntime.canStart)
      ) {
        const now = Date.now();
        if (now >= nextPostInstallStartAt) {
          nextPostInstallStartAt = now + LOCAL_RUNTIME_POST_INSTALL_START_RETRY_MS;
          setLocalSetupError('LM Studio is installed. Starting its local server...');
          await startDiscoveredLocalRuntime(nextRuntime);
        }
        continue;
      }
      if (nextRuntime.installed || nextRuntime.running || nextRuntime.canStart) {
        installDetected = true;
        setLocalSetupError(
          nextRuntime.runtimeId === 'lmstudio' && !nextRuntime.reachable
            ? 'LM Studio is installed, but its local server is not reachable yet. Open LM Studio, then start the Local Server from the Developer tab.'
            : null,
        );
        break;
      }
    }

    if (localInstallPollTokenRef.current === token) {
      setInstallPollingLocalRuntimeId(null);
      if (!installDetected) {
        setLocalSetupError(`${runtime.label} installation did not finish yet. Try Install again or open the download page.`);
      }
    }
  }, [refreshAgentModels, refreshLocalLlmStatus, startDiscoveredLocalRuntime]);

  const installLocalRuntimeModel = useCallback(async (runtime: LocalRuntimeDiscovery, model: string) => {
    const modelName = model.trim();
    if (!modelName) {
      setLocalSetupError('Choose a model to install.');
      return;
    }
    if (runtime.runtimeId !== 'ollama' && runtime.runtimeId !== 'lmstudio' && runtime.runtimeId !== 'llamacpp') {
      setLocalSetupError('Automatic model installation is not available for this runtime.');
      return;
    }

    setInstallingLocalModel({ runtimeId: runtime.runtimeId, model: modelName });
    setLocalSetupError(null);
    let polling = true;
    const pollProgress = (async () => {
      while (polling) {
        await waitMs(LOCAL_RUNTIME_INSTALL_POLL_INTERVAL_MS);
        if (!polling) break;
        await refreshLocalLlmStatus().catch(() => null);
      }
    })();
    try {
      const res = await apiClient.fetch('/api/local-llm/install-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runtimeId: runtime.runtimeId, model: modelName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error || data.installed === false) {
        throw new Error(data.error || data.message || `Could not install ${modelName}`);
      }
      if (data.settings?.baseUrl) setLocalSetupBaseUrl(data.settings.baseUrl);
      await refreshLocalLlmStatus();
      await refreshAgentModels('local').catch(() => { });
    } catch (e) {
      setLocalSetupError(e instanceof Error ? e.message : `Could not install ${modelName}`);
    } finally {
      polling = false;
      await pollProgress.catch(() => { });
      setInstallingLocalModel(null);
    }
  }, [refreshAgentModels, refreshLocalLlmStatus]);

  useEffect(() => {
    if (!installPollingLocalRuntimeId || !localLlmStatus) return;
    const runtime = localLlmStatus.runtimes?.find((item) => item.runtimeId === installPollingLocalRuntimeId);
    if (!runtime) return;
    if (!(runtime.installed || runtime.running || runtime.reachable || runtime.canStart)) return;
    setInstallPollingLocalRuntimeId(null);
    if (runtime.runtimeId !== 'lmstudio' || runtime.reachable) {
      setLocalSetupError(null);
    }
  }, [installPollingLocalRuntimeId, localLlmStatus]);

  useEffect(() => {
    return () => {
      localInstallPollTokenRef.current += 1;
    };
  }, []);


  useEffect(() => {
    if (!shouldCheckCodexCliLogin) {
      setCheckingCodexCliLogin(false);
      setCodexCliLoginRequired(false);
      return;
    }
    refreshCodexCliLoginStatus();
  }, [refreshCodexCliLoginStatus, shouldCheckCodexCliLogin]);

  useEffect(() => {
    if (!shouldCheckAntigravityCliLogin) {
      setCheckingAntigravityCliLogin(false);
      setAntigravityCliLoginRequired(false);
      setAntigravityCliStatus(null);
      return;
    }
    refreshAntigravityCliLoginStatus();
  }, [refreshAntigravityCliLoginStatus, shouldCheckAntigravityCliLogin]);

  useEffect(() => {
    if (!shouldCheckGrokCliLogin) {
      setCheckingGrokCliLogin(false);
      setGrokCliLoginRequired(false);
      setGrokCliStatus(null);
      return;
    }
    refreshGrokCliLoginStatus();
  }, [refreshGrokCliLoginStatus, shouldCheckGrokCliLogin]);

  useEffect(() => {
    if (!shouldCheckKimiCliLogin) {
      setCheckingKimiCliLogin(false);
      setKimiCliLoginRequired(false);
      setKimiCliStatus(null);
      return;
    }
    refreshKimiCliLoginStatus();
  }, [refreshKimiCliLoginStatus, shouldCheckKimiCliLogin]);

  // A sign-out from Settings must raise the open chat's sign-in gate at once.
  useEffect(() => {
    const onSignedOut = (event: Event) => {
      const signedOut = (event as CustomEvent<{ provider?: string }>).detail?.provider;
      if (signedOut === 'claude') void refreshClaudeCliLoginStatus();
      else if (signedOut === 'codex') void refreshCodexCliLoginStatus();
      else if (signedOut === 'antigravity') void refreshAntigravityCliLoginStatus();
      else if (signedOut === 'grok') void refreshGrokCliLoginStatus();
      else if (signedOut === 'kimi') void refreshKimiCliLoginStatus();
      else if (signedOut === 'meta') refreshMetaModelApiStatus().catch(() => { });
    };
    window.addEventListener(PROVIDER_SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(PROVIDER_SIGNED_OUT_EVENT, onSignedOut);
  }, [
    refreshAntigravityCliLoginStatus,
    refreshClaudeCliLoginStatus,
    refreshCodexCliLoginStatus,
    refreshGrokCliLoginStatus,
    refreshKimiCliLoginStatus,
    refreshMetaModelApiStatus,
  ]);

  useEffect(() => {
    if (!shouldCheckLocalLlm) {
      setCheckingLocalLlm(false);
      setLocalSetupError(null);
      return;
    }
    setLocalLlmStatus(null);
    clearLocalAgentModelState();
    refreshLocalLlmStatus();
  }, [clearLocalAgentModelState, refreshLocalLlmStatus, shouldCheckLocalLlm]);

  // Polling config for the open conversation. null = no polling.
  const [reloadConfig, setReloadConfig] = useState<{ url: string; ms: number } | null>(null);

  const createLocalTurnRenderer = useLocalTurnRenderer({
    activeKeyRef, appendedSteerRowsRef, setChat, setStreamingReply, setGoalByKey, setGoalLiveStatus,
  });

  const openChat = useCallback<OpenChat>(
    async (key, base, adoption) => {
      if (adoption && !sameConversationViewOwner(activeViewOwnerRef.current, adoption.sourceOwner)) return;
      // Adoption is a draft send moving onto its own canonical session; it
      // keeps its lease. Every other open is the user leaving this view.
      if (!adoption) detachSendFromView();
      openChatAbortRef.current?.abort();
      const controller = new AbortController();
      const requestId = openChatRequestRef.current + 1;
      openChatRequestRef.current = requestId;
      setOpeningSettingsEpoch(requestId);
      openChatAbortRef.current = controller;
      const pagedUrl = codexSessionPageUrl(base.url);
      const workerPagedUrl = workerSessionPageUrl(base.url);
      if (workerPagedUrl) beginSessionOpenTiming(key);
      const preview = workerPagedUrl && !base.initialMessages ? readSessionOpenPreview(base.url) : null;
      conversationEtagRef.current = null;
      clearComposerAdoption(key);
      const lineageSessionId = !base.forkLineage && isAgentCliSource(base.source)
        ? localSessionIdsFromSendUrl(base.url)?.sessionId
        : undefined;
      const lineageProvider = cliProviderForKey(key);
      const cachedLineage = lineageSessionId ? peekForkLineage(lineageProvider, lineageSessionId) : undefined;
      // Only a session already known to be a fork waits; any other session must
      // not pay for a lookup that usually finds nothing.
      const forkLineagePending = !!lineageSessionId && !cachedLineage && (
        hasForkTargetLink(lineageProvider, lineageSessionId)
        || (sidebarForkInfoRef.current?.provider === lineageProvider && sidebarForkInfoRef.current.info.has(lineageSessionId))
      );
      const viewOwner = replaceConversationView(key, {
        title: base.title,
        meta: base.meta,
        // A draft's displayed meta is not a safe substitute for its cwd. Live
        // voice needs this canonical value before its first spoken turn so a
        // new Codex or Claude draft can discover Realtime rather than falling back to
        // Pocket while it waits for the session route to exist.
        cwd: base.cwd,
        source: base.source,
        forkLineage: base.forkLineage ?? cachedLineage,
        forkLineagePending,
        messages: base.initialMessages ?? preview ?? null,
        loading: !base.initialMessages && !preview,
        error: null,
        sessionLoadError: false,
        warnings: base.initialWarnings,
        retryUrl: base.url,
        providerTurnActive: false,
        transcriptReady: !workerPagedUrl,
        providerTurnLifecycle: preview ? 'unavailable' : undefined,
        workerEarlierPending: workerPagedUrl && !base.initialMessages ? true : undefined,
      }, adoption);
      if (!viewOwner) return;
      const startForkLineageGateTimeout = !lineageSessionId ? undefined : loadForkLineageForOpen({
        provider: lineageProvider,
        sessionId: lineageSessionId,
        cached: cachedLineage,
        signal: controller.signal,
        onLineage: (forkLineage) => {
          if (openChatRequestRef.current !== requestId || !sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)) return;
          setChatForOwner(viewOwner, (current) => ({ ...current, forkLineage: forkLineage ?? undefined }));
        },
        onGateRelease: () => {
          if (openChatRequestRef.current !== requestId || !sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)) return;
          setChatForOwner(viewOwner, (current) => current.forkLineagePending ? { ...current, forkLineagePending: false } : current);
        },
      });
      // Remember this conversation for the tab it belongs to so switching away
      // and back reopens it. Drop the caller's seeded transcript: a restore is
      // a cold open and must refetch rather than replay a stale snapshot.
      {
        const { initialMessages: _seeded, initialWarnings: _seededWarnings, ...restorable } = base;
        lastOpenChatByProviderRef.current[
          isAgentCliSource(base.source) ? cliProviderForKey(key) : providerRef.current
        ] = { key, base: restorable };
      }
      // Keep the provider selector in lockstep with the session being opened.
      // The composer model, the assistant brand avatar, and the scheduled-task
      // setup all key off the provider; when the selector drifted from the open
      // session (e.g. a Claude session left open while the selector was switched
      // to Codex) scheduling ran under the wrong provider and showed the wrong
      // brand icon. Only CLI sessions carry a provider in their key.
      if (isAgentCliSource(base.source)) setProvider(cliProviderForKey(key));
      // Opening an existing conversation abandons any response that belonged
      // to the previous view. Reset this synchronously so unrelated web chats
      // do not inherit a disabled composer or Continue-in-CLI button.
      setResponding(false);
      setStreamingReply(false);
      setDraftSendEnabled(false);
      draftSendRef.current = null;
      setReviewFocus(null);
      setChatReviewSummary(null);
      setGoalLiveStatus(null);
      clearUsageLimitRuntimeWait();
      const externalPoll = isAgentCliSource(base.source) && supportsExternalTranscriptObservation(cliProviderForKey(key));
      const shouldPoll = !workerPagedUrl && (externalPoll || !!pagedUrl || base.reload === true);
      setReloadConfig(shouldPoll
        ? {
          url: pagedUrl || base.url,
          ms: externalPoll || pagedUrl ? CODEX_TRANSCRIPT_POLL_MS : base.reloadMs ?? 5000,
        }
        : null);
      replaceSessionNav(base.sendUrl ? { sendUrl: base.sendUrl, fetchUrl: base.url } : null);
      setContextControl(null);
      setPonytailMode(DEFAULT_PONYTAIL_MODE);
      setComputerControlEnabled(computerPreferenceRef.current);
      adoptComputerBackend(null);
      setObsidianEnabled(false);
      setCapforgeEnabled(false);
      setReaEnabled(false);
      setBuilderEnabled(false);
      pointerContextSetting.reset();
      setChromeDevToolsTarget('isolated');
    setBuilderEnabled(false);
    pointerContextSetting.reset();
      setVoiceMode(DEFAULT_VOICE_MODE_PREFERENCE);
      setVoiceName(null);
      setVoiceFilter(DEFAULT_VOICE_FILTER_PRESET);
      if (workerPagedUrl && !preview && !base.initialMessages) {
        void fetchOpeningSessionPreview(workerPagedUrl, controller.signal)
          .then((messages) => {
            if (controller.signal.aborted || openChatRequestRef.current !== requestId
              || !sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)
              || !messages) return;
            setChatForOwner(viewOwner, (current) => current.loading
              ? { ...current, messages, loading: false, providerTurnLifecycle: 'unavailable' }
              : current);
          }).catch(() => { /* Optional preview never replaces a canonical error. */ });
      }
      try {
        let res = workerPagedUrl ? await fetchOpeningWorkerPage(workerPagedUrl, controller.signal) : await apiClient.fetch(pagedUrl || chatGptTranscriptUrl(base.url), {
          signal: controller.signal,
          cache: 'no-store',
        });
        let data = await res.json();
        const workerProjection = workerPageLegacyProjection(data);
        if (workerProjection) {
          data = { ...data, ...workerProjection };
        }
        if (openChatRequestRef.current !== requestId
          || !sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)) return;
        conversationEtagRef.current = res.headers.get('etag');
        if (data.error) {
          forgetSessionOpenPreview(base.url);
          setClaudeCliLoginRequired(data.code === CLAUDE_CLI_LOGIN_REQUIRED_CODE);
          setChatForOwner(viewOwner, (c) => ({
            ...c,
            loading: false,
            error: data.error,
            sessionLoadError: true,
            errorCode: typeof data.code === 'string' ? data.code : undefined,
            actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
          }));
          return;
        }
        const incoming: ChatMessage[] = data.messages || [];
        const initial = base.initialMessages;
        // Grok CLI's persisted transcript carries tool boundaries that its live
        // stream omits. Gemini/Grok.com detail GETs are themselves canonical
        // provider readbacks, so those may also legitimately shrink a snapshot
        // after a branch change or deletion.
        const authoritativeBrowserRead = base.source === 'gemini' || base.source === 'grok-web';
        const reconciled = initial && incoming.length < initial.length && base.source !== 'grok' && !authoritativeBrowserRead
          ? initial
          : incoming;
        const page = sessionPagePayload(data);
        if (workerProjection && !base.initialMessages) rememberSessionOpenPreview(base.url, reconciled);
        const incompleteWorkerPage = !!workerPagedUrl && !workerProjection;
        const workerLifecycle = data.conversation?.lifecycle?.status;
        setChatForOwner(viewOwner, (current) => ({
          // A freshly created Claude/ChatGPT conversation has no server-side
          // title yet — the conversation route falls back to the literal
          // string "Untitled" rather than omitting it, so prefer the caller's
          // (usually prompt-derived) title over that placeholder specifically.
        title: data.title && data.title !== 'Untitled' ? data.title : base.title,
        meta: base.meta,
        // Worker pages carry cwd in conversation metadata. Apply it with the
        // first readable transcript so New Session Here has the active folder
        // before the background polling bridge publishes its next snapshot.
        cwd: typeof data.cwd === 'string' && data.cwd ? data.cwd
          : workerPagedUrl && typeof data.conversation?.cwd === 'string' && data.conversation.cwd
            ? data.conversation.cwd : base.cwd,
        source: base.source,
          // The lineage request runs beside this one and may already have landed.
          forkLineage: base.forkLineage ?? current.forkLineage,
          forkLineagePending: current.forkLineagePending,
          workerEarlierPending: !workerPagedUrl ? undefined
            : current.transcriptReady || !workerProjection ? current.workerEarlierPending
            : (page?.pageStart ?? 0) > 0,
          // The polling bridge owns the assembled window. The opening GET is
          // latest-page-only and must not shrink an already restored history.
          messages: workerPagedUrl && current.messages !== null ? current.messages : reconciled,
          loading: incompleteWorkerPage && current.messages === null,
          error: null,
          sessionLoadError: false,
          errorCode: undefined,
          actionUrl: undefined,
          retryUrl: base.url,
          providerTurnActive: workerPagedUrl ? workerLifecycle === 'active' : data.activeTurn === true,
          providerTurnLifecycle: workerPagedUrl
            ? 'unavailable'
            : undefined,
          warnings: Array.isArray(data.warnings)
            ? data.warnings.filter((warning: unknown): warning is string => typeof warning === 'string')
            : undefined,
          ...(page && reconciled === incoming ? {
            page: {
              baseUrl: base.url,
              pageStart: page.pageStart,
              totalMessages: page.totalMessages,
              estimatedContextTokens: page.estimatedContextTokens,
              loadingEarlier: false,
              workerCursor: typeof data.workerCursor === 'string' ? data.workerCursor : null,
            },
          } : {}),
        }));
        setPermissionMode(normalizePermissionMode(data.settings?.permissionMode));
        setPonytailMode(normalizePonytailMode(data.settings?.ponytailMode));
        setComputerControlEnabled(data.settings?.computerControl === true);
        adoptComputerBackend(normalizeComputerBackend(data.settings?.computerBackend));
        setObsidianEnabled(data.settings?.obsidian === true);
        setCapforgeEnabled(data.settings?.capforge === true);
        setReaEnabled(data.settings?.rea === true);
        setBuilderEnabled(data.settings?.cortexBuilder === true);
        pointerContextSetting.load(data.settings);
        setChromeDevToolsTarget(normalizeChromeDevToolsTarget(data.settings?.chromeDevToolsTarget));
        setVoiceNarration(normalizeVoiceNarrationVerbosity(data.settings?.voiceNarration));
        setVoiceMode(normalizeVoiceModePreference(data.settings?.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE));
        setVoiceName(typeof data.settings?.voiceName === 'string' ? data.settings.voiceName : null);
        setVoiceFilter(normalizeVoiceFilterPreset(data.settings?.voiceFilter, DEFAULT_VOICE_FILTER_PRESET));
        setVoicePersona(normalizeRealtimePersona(data.settings?.voicePersona));
        setOpeningSettingsEpoch(null);
        const runtimeUrl = usageLimitRuntimeStateUrl(base.url);
        if (runtimeUrl) {
          try {
            const runtimeState = await readSessionRuntime(runtimeUrl, controller.signal);
            if (openChatRequestRef.current === requestId
              && sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)) {
              restoreUsageLimitWait(key, base.url, runtimeState.usageLimit);
            }
          } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') throw error;
            // Runtime readback is best-effort. Never invent a stale wait from
            // transcript text when the live registry cannot confirm it.
          }
        }
      } catch (e: any) {
        if (controller.signal.aborted || openChatRequestRef.current !== requestId
          || !sameConversationViewOwner(activeViewOwnerRef.current, viewOwner)) return;
        setChatForOwner(viewOwner, (c) => ({ ...c, loading: false, error: e.message || String(e), sessionLoadError: true }));
      } finally {
        startForkLineageGateTimeout?.();
        if (openChatAbortRef.current === controller) openChatAbortRef.current = null;
      }
    },
    [clearComposerAdoption, clearUsageLimitRuntimeWait, detachSendFromView, replaceConversationView, replaceSessionNav, restoreUsageLimitWait, setChatForOwner],
  );

  const requestTaskNotificationSidebarReveal = useCallback((request: TaskNotificationSidebarRevealRequest) => {
    // `openChat` publishes its imperative owner before returning. If it refused
    // navigation (for example while first-send preparation owns the view), do
    // not reveal a row for a conversation that did not become active.
    if (activeKeyRef.current !== request.key) return;
    setSidebarOpen(true);
    setTab(request.sidebarTab === 'autoreply' ? 'autoreply' : 'local');
    setTaskNotificationRevealRequest(request);
  }, [setSidebarOpen]);
  const finishTaskNotificationSidebarReveal = useCallback((requestId: number) => {
    setTaskNotificationRevealRequest((current) => current?.id === requestId ? null : current);
  }, []);
  useEffect(() => {
    setTaskNotificationRevealRequest((current) => {
      if (!current) return current;
      const navigatedElsewhere = activeKey !== current.key;
      return navigatedElsewhere
        || provider !== current.provider
        || cliSourceForProvider(provider) !== current.source
        || tab !== (current.sidebarTab === 'autoreply' ? 'autoreply' : 'local')
        || !sidebarOpen
        || chat.sessionLoadError === true
        ? null
        : current;
    });
  }, [activeKey, chat.sessionLoadError, provider, sidebarOpen, tab]);
  useTaskNotificationActivation(openChat, requestTaskNotificationSidebarReveal, setProvider);
  const taskNotificationPermissionOnboarding = useTaskNotificationPermissionOnboarding();

  const loadEarlierMessages = useCallback(async (): Promise<boolean> => {
    const page = chat.page;
    const key = activeKey;
    const owner = activeViewOwner;
    if (!page || page.loadingEarlier || page.pageStart <= 0 || !key) return false;
    const workerUrl = page.workerCursor ? workerSessionPageCursorUrl(page.baseUrl, page.workerCursor) : null;
    const url = workerUrl || codexSessionPageUrl(page.baseUrl, page.pageStart);
    if (!url) return false;

    setChatForOwner(owner, (current) => current.page?.baseUrl === page.baseUrl
      ? { ...current, page: { ...current.page, loadingEarlier: true } }
      : current);
    try {
      let res = await apiClient.fetch(url);
      let data = await res.json().catch(() => ({}));
      let workerProjection = workerUrl ? workerPageLegacyProjection(data) : null;
      if (workerUrl && (!res.ok || data.error || !workerProjection || !workerProjection.messages.length)) {
        const fallbackUrl = codexSessionPageUrl(page.baseUrl, page.pageStart);
        if (!fallbackUrl) throw new Error(data.error || 'Could not load earlier messages');
        res = await apiClient.fetch(fallbackUrl);
        data = await res.json().catch(() => ({}));
        workerProjection = null;
      }
      const incoming: ChatMessage[] = workerProjection?.messages || (Array.isArray(data.messages) ? data.messages : []);
      const nextPage = sessionPagePayload(data);
      if (!res.ok || data.error || (!workerProjection && !nextPage)) throw new Error(data.error || 'Could not load earlier messages');
      if (!sameConversationViewOwner(activeViewOwnerRef.current, owner)
        || (!workerProjection && nextPage!.pageEnd !== page.pageStart)) return false;

      setChatForOwner(owner, (current) => {
        if (current.page?.baseUrl !== page.baseUrl || current.page.pageStart !== page.pageStart) return current;
        const nextStart = workerProjection
          ? Math.max(0, current.page.pageStart - incoming.length)
          : nextPage!.pageStart;
        return {
          ...current,
          messages: preserveAssistantMetadata(
            [...incoming, ...(current.messages || [])],
            current.messages,
          ),
          ...(current.workerEarlierPending === undefined ? {} : { workerEarlierPending: nextStart > 0 }),
          page: {
            ...current.page,
            pageStart: nextStart,
            totalMessages: Math.max(current.page.totalMessages, workerProjection ? current.page.totalMessages : nextPage!.totalMessages),
            estimatedContextTokens: workerProjection ? current.page.estimatedContextTokens : nextPage!.estimatedContextTokens,
            loadingEarlier: false,
            workerCursor: workerProjection ? workerProjection.workerCursor : null,
          },
        };
      });
      return true;
    } catch {
      setChatForOwner(owner, (current) => current.page?.baseUrl === page.baseUrl
        ? { ...current, page: { ...current.page, loadingEarlier: false } }
        : current);
      return false;
    }
  }, [activeKey, activeViewOwner, chat.page, setChatForOwner]);

  const openDraftChat = useCallback<OpenDraftChat>(
    (key, base, create) => {
      openChatAbortRef.current?.abort();
      openChatRequestRef.current += 1;
      const navigationEpoch = openChatRequestRef.current;
      const draftOwner = replaceConversationView(key, {
        title: base.title,
        meta: base.meta,
        // A supported first-turn voice draft has no persisted session route yet.
        // Keep its canonical directory in renderer state so ChatView can run
        // the realtime capability probe instead of defaulting to local voice.
        cwd: base.cwd,
        source: base.source,
        forkLineage: base.forkLineage,
        messages: [],
        loading: false,
        error: null,
        composerInitialText: base.initialComposerText,
        composerInitialFiles: base.initialComposerFiles,
        draftImportSummary: base.draftImportSummary,
      });
      if (!draftOwner) return;
      const ownsDraftView = () => (
        openChatRequestRef.current === navigationEpoch
        && sameConversationViewOwner(activeViewOwnerRef.current, draftOwner)
      );
      conversationEtagRef.current = null;
      clearComposerAdoption(null);
      setReloadConfig(null);
      replaceSessionNav(null);
      setReviewFocus(null);
      setChatReviewSummary(null);
      setResponding(false);
      setStreamingReply(false);
      setGoalLiveStatus(null);
      clearUsageLimitRuntimeWait();
      setPendingApproval(null);
      setVoiceApproval(null);
      setPonytailMode(DEFAULT_PONYTAIL_MODE);
      setComputerControlEnabled(computerPreferenceRef.current);
      adoptComputerBackend(null);
      setObsidianEnabled(false);
      setCapforgeEnabled(false);
      setReaEnabled(false);
      setBuilderEnabled(false);
      pointerContextSetting.reset();
      setChromeDevToolsTarget('isolated');
    setBuilderEnabled(false);
    pointerContextSetting.reset();
      setVoiceMode(DEFAULT_VOICE_MODE_PREFERENCE);
      setVoiceName(null);
      setVoiceFilter(DEFAULT_VOICE_FILTER_PRESET);
      setDraftSendEnabled(true);

      draftSendRef.current = async (text, files, voiceOptions) => {
        handoffEventRef.current = null;
        setPendingHandoff(null);
        agentRename.reset();
        // All draft sources can carry attachments now; each create() stages them
        // to its own backend (Claude.ai / ChatGPT file APIs, or the new local
        // session's working dir) before sending the first message.
        const fileList = files ?? [];
        const localRouteDraft = isAgentCliSource(base.source);
        const voiceTurn = localRouteDraft && isVoiceTurnOptions(voiceOptions);
        const voiceLanguage = voiceTurn ? voiceOptions.language : 'en';
        const voiceNarration = voiceTurn ? normalizeVoiceNarrationVerbosity(voiceOptions.narration) : 'normal';
        if (localRouteDraft && canOpenMcpCommand(provider, text) && fileList.length === 0) {
          setMcpModalInitialView(mcpManagerViewForCommand(text));
          setMcpModalOpen(true);
          return;
        }

        const sendLease = messageSendGateRef.current!.tryAcquire('draft', key);
        if (!sendLease) return;
        try {

        // Render the submitted message before context collection, file staging,
        // or session creation. Blob URLs make draft image previews synchronous.
        const sentAt = new Date().toISOString();
        const draftMessage = localPreviewMessage(text, fileList, sentAt);
        setChatForOwner(draftOwner, (c) => ownsDraftView()
          ? {
              ...c,
              error: null,
              turnLimit: undefined,
              messages: [draftMessage],
            }
          : c);
        setResponding(true);
        setStreamingReply(false);
        setGoalLiveStatus(null);
        clearUsageLimitRuntimeWait();
        // List the new session in the sidebar now rather than when the
        // provider's transcript finally reaches the session catalog.
        if (localRouteDraft) {
          beginPendingSessionRow(
            key,
            base.source === 'antigravity' ? 'antigravity' : base.source === 'grok' ? 'grok' : provider,
            promptDisplayTitle(text) || base.title,
          );
        }

        let renderer: ReturnType<typeof createLocalTurnRenderer> | null = null;
        let draftStreamController: AbortController | null = null;
        const voiceTurnPlayback = voiceTurn
          ? new LocalVoiceTurnPlayback({ language: voiceLanguage, narration: voiceNarration, onReply: voiceOptions?.onReply })
          : null;
        try {
          const browserContext = localRouteDraft
            ? await prepareBrowserContextForSend(key, text, { spoken: voiceTurn })
            : ({ prompt: text, attached: false } satisfies BrowserPromptContext);
          if (browserContext.snapshot) {
            updateBrowserContextFromSnapshot(browserContext.snapshot);
            setBrowserOpen(true);
          }
          const promptText = browserContext.prompt;
          const browserMemory = mergeHiddenMemory(
            browserContext.browserMemory,
            isAgentCliSource(base.source) ? computerMacroContextRef.current?.promptMemory : undefined,
          );

          // Local-CLI drafts stream their first turn (and any /goal continuation
          // turns) live through the same renderer an existing-session send uses, so
          // the reasoning/tool trail appears as it happens instead of all at once.
          const activeRenderer = localRouteDraft
            ? createLocalTurnRenderer(key, !voiceTurn, ownsDraftView)
            : null;
          renderer = activeRenderer;
          // Local drafts can be hard-stopped too: the first-turn route publishes a
          // turnId that Stop POSTs to /api/session/new/interrupt.
          const draftProvider: Provider = base.source === 'antigravity'
            ? 'antigravity'
            : base.source === 'grok'
              ? 'grok'
              : provider;
          streamControlRef.current = localRouteDraft
            ? {
                interruptUrl: '/api/session/new/interrupt',
                steerUrl: '/api/session/new/steer',
                turnId: null,
                provider: draftProvider,
                startKey: key,
                sendToken: sendLease.token,
              }
            : null;
          if (activeRenderer) activeTurnRendererRef.current = { startKey: key, renderer: activeRenderer };
          draftStreamController = localRouteDraft ? new AbortController() : null;
          if (draftStreamController) draftStreamAbortRef.current = draftStreamController;
          const created = await create(
            promptText,
            fileList,
            browserMemory,
            browserContext.workspaceOwner,
            (approval) => {
              if (ownsDraftView()) setPendingApproval(approval);
              if (voiceOptions?.onApproval) voiceOptions.onApproval();
              else if (voiceTurn && isVoiceEligibleApproval(approval)) announceVoiceApproval(approval, voiceLanguage);
            },
            isAgentCliSource(base.source) && computerControlEnabledRef.current,
            isAgentCliSource(base.source) && obsidianEnabledRef.current,
            isAgentCliSource(base.source) && reaEnabledRef.current,
            voiceOptions,
            activeRenderer
              ? (msg) => {
                if (isSessionHandoffEvent(msg)) {
                  handoffEventRef.current = msg;
                  return;
                }
                if (handleComposerRequestEvent(msg)) return;
                if (agentRename.handleStreamEvent(msg)) return;
                if (msg.type === 'stopped') {
                  handoffEventRef.current = null;
                  setPendingHandoff(null);
                  return;
                }
                if (msg.type === 'approval_resolved') {
                  const resolvedId = String(msg.id || '');
                  setPendingApproval((current) => current?.id === resolvedId ? null : current);
                  setVoiceApproval((current) => current?.id === resolvedId ? null : current);
                }
                if (msg.type === 'session_identified') {
                  if (typeof msg.slug === 'string' && typeof msg.sessionId === 'string') {
                    identifyPendingSessionRow(key, msg.slug, msg.sessionId);
                    agentRename.identify({
                      provider: draftProvider, slug: msg.slug, sessionId: msg.sessionId,
                      key: `${draftProvider}:local:${msg.slug}:${msg.sessionId}`, title: base.title,
                    });
                  }
                  return; // bookkeeping only — not a transcript event
                }
                if (msg.type === 'turn') {
                  registerDraftNotificationOwner(msg, key);
                  if (typeof msg.slug === 'string') {
                    locatePendingSessionRow(key, msg.slug, typeof msg.cwd === 'string' ? msg.cwd : null);
                  }
                  setPendingSessionTitle(key, msg.titlePending === true);
                  const control = streamControlRef.current;
                  if (control?.startKey === key && typeof msg.turnId === 'string') {
                    control.turnId = msg.turnId;
                    if (pendingTurnStopTokenRef.current === control.sendToken) {
                      pendingTurnStopTokenRef.current = null;
                      postTurnInterrupt(control);
                    }
                  }
                  return; // bookkeeping only — not a transcript event
                }
                voiceTurnPlayback?.markVoiceEngineEvent(msg);
                if (msg.type === 'steer_applied' && typeof msg.clientMessageId === 'string') {
                  const steering = pendingSteerSubmissionsRef.current.get(msg.clientMessageId);
                  if (steering) activeRenderer.interjectUserMessage({ ...steering, clientMessageId: msg.clientMessageId });
                  appliedSteerIdsRef.current.add(msg.clientMessageId);
                  activeRenderer.beginAssistantAfterSteer(msg.clientMessageId);
                  pendingSteerSubmissionsRef.current.delete(msg.clientMessageId);
                  setSteeringState('idle');
                  setSteeringError(null);
                  return;
                }
                if (msg.type === 'steer_error') {
                  if (typeof msg.clientMessageId === 'string') pendingSteerSubmissionsRef.current.delete(msg.clientMessageId);
                  setSteeringState('idle');
                  setSteeringError(typeof msg.error === 'string' ? msg.error : 'Could not steer the active response.');
                  return;
                }
                if (msg.type === 'done') {
                  if (handoffEventRef.current && typeof msg.slug === 'string' && typeof msg.sessionId === 'string') {
                    setPendingHandoff({ event: handoffEventRef.current, source: {
                      provider: draftProvider, slug: msg.slug, sessionId: msg.sessionId, title: base.title,
                    } });
                    handoffEventRef.current = null;
                  }
                  if (typeof msg.slug === 'string' && typeof msg.sessionId === 'string') {
                    agentRename.identify({
                      provider: draftProvider, slug: msg.slug, sessionId: msg.sessionId,
                      key: `${draftProvider}:local:${msg.slug}:${msg.sessionId}`, title: base.title,
                    });
                  }
                  activeRenderer.complete(String(msg.reply || ''), msg.model);
                  return;
                }
                activeRenderer.handle(msg);
              }
              : undefined,
            isAgentCliSource(base.source) && builderEnabledRef.current,
            isAgentCliSource(base.source) && capforgeEnabledRef.current,
            draftStreamController?.signal,
          );
          await renderer?.finish();
          await voiceTurnPlayback?.finish();
          noteBrowserMemorySent(key, browserContext);
          noteBrowserMemorySent(created.key, browserContext);
          const createdIds = created.base.sendUrl ? localSessionIdsFromSendUrl(created.base.sendUrl) : null;
          if (createdIds) identifyPendingSessionRow(key, createdIds.slug, createdIds.sessionId);
          setProjectsRefreshNonce((value) => value + 1);
          if (!ownsDraftView()) return;
          setDraftSendEnabled(false);
          draftSendRef.current = null;
          setResponding(false);
          setStreamingReply(false);
          setPendingApproval(null);
          setVoiceApproval(null);
          // Hand the already-streamed rows to openChat so the transcript doesn't
          // flash empty before the server re-fetch reconciles it. openChat won't
          // let the re-fetch shrink below these.
          const streamed = renderer?.snapshot() ?? [];
          markComposerAdoption(created.key);
          openChat(created.key, {
            ...created.base,
            initialMessages: created.base.initialMessages ?? [
              draftMessage,
              ...streamed,
            ],
          }, { sourceOwner: draftOwner });
        } catch (e: any) {
          voiceTurnPlayback?.cancel();
          // The first turn failed or was stopped after the provider had
          // already persisted a session. Adopt that session (with the rows
          // streamed so far) so it is listed, resumable, and shows its error,
          // instead of leaving it behind a draft that never completes.
          const strandedChat = e?.strandedChat as { key: string; base: OpenChatBase } | undefined;
          const strandedIds = strandedChat?.base.sendUrl ? localSessionIdsFromSendUrl(strandedChat.base.sendUrl) : null;
          if (strandedIds) identifyPendingSessionRow(key, strandedIds.slug, strandedIds.sessionId);
          if (strandedChat) setProjectsRefreshNonce((value) => value + 1);
          const adoptStrandedChat = async (error: string | null) => {
            if (!strandedChat) return;
            setDraftSendEnabled(false);
            draftSendRef.current = null;
            markComposerAdoption(strandedChat.key);
            const adoptionEpoch = openChatRequestRef.current + 1;
            await openChat(strandedChat.key, {
              ...strandedChat.base,
              initialMessages: [
                draftMessage,
                ...(renderer?.snapshot() ?? []),
              ],
            }, { sourceOwner: draftOwner });
            if (error
              && activeKeyRef.current === strandedChat.key
              && openChatRequestRef.current === adoptionEpoch) {
              setChatForOwner(activeViewOwnerRef.current, (c) => isTurnLimitCode(e?.code)
                ? { ...c, turnLimit: { code: e.code, message: error, text, files, answered: !!renderer?.snapshot().length } }
                : { ...c, error, errorCode: typeof e?.code === 'string' ? e.code : undefined,
                  diagnosticIncident: normalizeFeatureIncident(e?.diagnosticContext) ?? undefined });
            }
          };
          // A user stop before the session was created: keep the partial
          // transcript, stay in draft mode so the next send starts fresh, and
          // don't surface it as a failure.
          if (e?.stopped) {
            renderer?.cancel();
            if (!ownsDraftView()) return;
            setResponding(false);
            setStreamingReply(false);
            setPendingApproval(null);
            setVoiceApproval(null);
            await adoptStrandedChat(null);
            return;
          }
          renderer?.cancel();
          if (!ownsDraftView()) return;
          const claudeLoginRequired = isClaudeCliLoginRequired(e);
          const codexLoginRequired = isCodexCliLoginRequired(e);
          const apiKeyAttention = isProviderApiKeyInvalid(e) && (provider === 'claude' || provider === 'codex') ? provider : null;
          const antigravityLoginRequired = isAntigravityCliLoginRequired(e);
          const antigravityInstallMissing = isAntigravityCliNotInstalled(e);
          const grokLoginRequired = isGrokCliLoginRequired(e);
          const grokInstallMissing = isGrokCliNotInstalled(e);
          const kimiLoginRequired = isKimiCliLoginRequired(e);
          const kimiInstallMissing = isKimiCliNotInstalled(e);
          const kimiPurchaseRequired = isKimiCliPurchaseRequired(e);
          setClaudeCliLoginRequired(claudeLoginRequired);
          setCodexCliLoginRequired(codexLoginRequired);
          setProviderApiKeyAttention(apiKeyAttention);
          setAntigravityCliLoginRequired(antigravityLoginRequired);
          setGrokCliLoginRequired(grokLoginRequired);
          setKimiCliLoginRequired(kimiLoginRequired || kimiPurchaseRequired);
          if (antigravityInstallMissing) {
            setAntigravityCliStatus({
              loggedIn: false,
              installed: false,
              error: e?.message || 'Antigravity CLI (agy) is not installed.',
            });
          }
          if (grokInstallMissing) {
            setGrokCliStatus({ loggedIn: false, installed: false, error: e?.message || 'Grok Build CLI is not installed.' });
          }
          if (kimiInstallMissing) {
            setKimiCliStatus({ loggedIn: false, installed: false, error: e?.message || 'Kimi Code CLI is not installed.' });
          }
          if (kimiPurchaseRequired) {
            setKimiCliStatus({ loggedIn: false, installed: true, purchaseRequired: true, error: e?.message || 'Kimi Code requires an active paid plan.' });
          }
          const draftError = apiKeyAttention || claudeLoginRequired || codexLoginRequired || antigravityLoginRequired || antigravityInstallMissing || grokLoginRequired || grokInstallMissing || kimiLoginRequired || kimiInstallMissing || kimiPurchaseRequired
            ? null
            // A full disk: friendly translated text instead of a raw ENOSPC the AI cannot fix.
            : isDiskFullError(e) ? t_disk('sendFailedNoDraft') : e?.message || 'Could not create session';
          if (isDiskFullError(e)) diskStore.reportDiskFull();
          setResponding(false);
          setStreamingReply(false);
          if (strandedChat) {
            await adoptStrandedChat(draftError);
            return;
          }
          setChatForOwner(draftOwner, (c) => ownsDraftView()
            ? draftError && isTurnLimitCode(e?.code) ? { ...c, turnLimit: { code: e.code, message: draftError, text, files, answered: !!renderer?.snapshot().length } } : {
                ...c,
                error: draftError,
                errorCode: typeof e?.code === 'string' ? e.code : undefined,
                diagnosticIncident: normalizeFeatureIncident(e?.diagnosticContext) ?? undefined,
              }
            : c);
        } finally {
          if (activeTurnRendererRef.current?.renderer === renderer) activeTurnRendererRef.current = null;
          if (draftStreamAbortRef.current === draftStreamController) draftStreamAbortRef.current = null;
          settlePendingSessionRow(key);
        }
        } finally {
          if (streamControlRef.current?.sendToken === sendLease.token) streamControlRef.current = null;
          if (messageSendGateRef.current!.release(sendLease)) {
            pendingSteerSubmissionsRef.current.clear();
            appendedSteerRowsRef.current.clear();
            appliedSteerIdsRef.current.clear();
            setSteeringState('idle');
            if (ownsDraftView()) {
              setResponding(false);
              setStreamingReply(false);
            }
          }
        }
      };
    },
    [beginPendingSessionRow, clearComposerAdoption, clearUsageLimitRuntimeWait, createLocalTurnRenderer, identifyPendingSessionRow, locatePendingSessionRow, markComposerAdoption, noteBrowserMemorySent, openChat, prepareBrowserContextForSend, provider, replaceConversationView, replaceSessionNav, setChatForOwner, t_disk, setPendingSessionTitle, settlePendingSessionRow, updateBrowserContextFromSnapshot],
  );

  // Aborts the in-flight streaming send (local CLI) when the user switches
  // sessions or the view unmounts, so a backgrounded stream stops writing into
  // a bubble the user is no longer looking at.
  const streamAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      draftStreamAbortRef.current?.abort();
      activeTurnRendererRef.current?.renderer.cancel();
      activeTurnRendererRef.current = null;
    };
  }, []);
  useEffect(() => {
    // A session switch mid-stream abandons the current stream. A local CLI send
    // lets go of its own stream once its provider accepts the turn, so a
    // pending Stop can still interrupt and a rejection can still return the draft.
    const localTurnStream = !!streamControlRef.current && !isReattachedTurnControl(streamControlRef.current);
    if (!localTurnStream) streamAbortRef.current?.abort();
    draftStreamAbortRef.current?.abort();
    draftStreamAbortRef.current = null;
    steerRequestAbortRef.current?.abort();
    streamControlRef.current = null;
    activeTurnRendererRef.current?.renderer.cancel();
    activeTurnRendererRef.current = null;
    pendingSteerSubmissionsRef.current.clear();
    appendedSteerRowsRef.current.clear();
    appliedSteerIdsRef.current.clear();
    setPendingApproval(null);
    setVoiceApproval(null);
    setSteeringState('idle');
    setSteeringError(null);
  }, [activeKey]);

  // Explicit user "stop": tell the backend to kill the running turn (which also
  // stops any /goal loop), then abort the local stream. The partially streamed
  // reply stays in the transcript.
  const stopStreaming = useCallback(() => {
    // Stop any local Jarvis playback immediately, then interrupt the network turn.
    voicePlayback.cancel();
    void getDesktopPetMainBridge()?.setActivity({
      activity: 'idle',
      contextId: activeKeyRef.current,
      outcome: 'stopped',
    }).catch(() => undefined);
    if (sendPreparingRef.current) sendPrepStopRequestedRef.current = true;
    const stop = streamControlRef.current;
    // Aborting the fetch alone leaves the backend turn running, so a turn whose
    // id has not arrived yet keeps its stream open until the id lands, then
    // interrupts (see the `turn` event handlers).
    const deferInterrupt = !!stop && !stop.turnId && !isReattachedTurnControl(stop);
    if (stop?.turnId) postTurnInterrupt(stop);
    else if (deferInterrupt) pendingTurnStopTokenRef.current = stop.sendToken;
    // A re-attached turn has no stream whose `finally` would release it.
    if (stop && isReattachedTurnControl(stop)) {
      setReattachedTurnView((current) => (
        current?.key === stop.startKey
        && current.turnId === stop.turnId
        && current.provider === stop.provider
          ? null
          : current
      ));
      streamControlRef.current = null;
    }
    // Flip the UI out of the responding state immediately so the button reverts
    // to Send on click, instead of waiting for the aborted stream to unwind
    // through readNdjson → catch → finally (the source of the perceived lag).
    // The send's own `finally` sets the same state again, harmlessly.
    setResponding(false);
    setStreamingReply(false);
    // A usage-limit wait keeps its badge (as stopped) so the user still sees
    // why the turn ended; every other live status belongs to the stopped turn.
    setGoalLiveStatus((current) => (
      current?.status === 'usage_limited' ? usageLimitStoppedStatus(current) : null
    ));
    clearUsageLimitRuntimeWait();
    setSteeringState('idle');
    steerRequestAbortRef.current?.abort();
    activeTurnRendererRef.current?.renderer.cancel();
    if (!deferInterrupt) streamAbortRef.current?.abort();
  }, [clearUsageLimitRuntimeWait]);

  const steerMessage = useCallback(async (rawText: string) => {
    const text = rawText.trim();
    const startKey = activeKeyRef.current;
    if (!text) throw new Error('A steering message is required.');
    if (pendingSteerSubmissionsRef.current.size > 0) {
      throw new Error('A steering message is already being applied.');
    }

    const clientMessageId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const submission = { text, timestamp };
    pendingSteerSubmissionsRef.current.set(clientMessageId, submission);
    setSteeringState('submitting');
    setSteeringError(null);

    const requestController = new AbortController();
    steerRequestAbortRef.current = requestController;
    try {
      let control: ActiveStreamControl | null = null;
      // The stream publishes its turn id immediately after registration, but a
      // very fast composer submit can beat that first NDJSON event. Keep the
      // draft in "Steering…" state briefly instead of sending an empty id.
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const candidate = streamControlRef.current;
        if (candidate?.startKey === startKey && candidate.turnId) {
          control = candidate;
          break;
        }
        if (requestController.signal.aborted) throw new DOMException('Steering cancelled', 'AbortError');
        await new Promise((resolve) => window.setTimeout(resolve, 25));
      }

      if (!control?.turnId) throw new Error('The active response is still starting. Try steering again.');
      if (control.provider === 'local') throw new Error('Conversation steering is disabled for Local LLM.');
      if (activeKeyRef.current !== control.startKey) throw new Error('The active conversation changed.');

      // The server denies a turn's open permission card when a steer lands.
      // Hold the message until the user answers the card, so a reply such as
      // "I don't see the request" never silently becomes a denial.
      if (isPermissionCard(pendingApprovalRef.current)) {
        setSteeringState('awaiting_approval');
        while (isPermissionCard(pendingApprovalRef.current)) {
          if (requestController.signal.aborted) throw new DOMException('Steering cancelled', 'AbortError');
          await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
        if (activeKeyRef.current !== control.startKey) throw new Error('The active conversation changed.');
        setSteeringState('submitting');
      }

      const res = await apiClient.fetch(control.steerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnId: control.turnId, clientMessageId, message: text }),
        signal: requestController.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const fallback = data?.code === 'turn_not_found' || data?.code === 'turn_finished'
          ? 'The response just finished. Send this as the next message.'
          : 'Could not steer the active response.';
        throw Object.assign(new Error(data?.error || fallback), { code: data?.code });
      }

      const activeRenderer = activeTurnRendererRef.current;
      if (activeRenderer?.startKey === startKey) {
        activeRenderer.renderer.interjectUserMessage({ ...submission, clientMessageId });
      }
      setPendingApproval(null);
      setVoiceApproval(null);

      if (data?.disposition === 'native' || appliedSteerIdsRef.current.has(clientMessageId)) {
        activeRenderer?.renderer.beginAssistantAfterSteer(clientMessageId);
        pendingSteerSubmissionsRef.current.delete(clientMessageId);
        setSteeringState('idle');
      } else {
        setSteeringState(data?.disposition === 'queued' ? 'queued' : 'applying');
      }
    } catch (error) {
      pendingSteerSubmissionsRef.current.delete(clientMessageId);
      setSteeringState('idle');
      throw error;
    } finally {
      if (steerRequestAbortRef.current === requestController) steerRequestAbortRef.current = null;
    }
  }, []);

  const decideApproval = useCallback(async (decision: ApprovalUiDecision, answers?: Record<string, string[]>) => {
    const approval = pendingApproval;
    if (!approval) return false;
    const approvalUrl = approval.url.replace(/([?#].*)?$/, '/approval$1');
    try {
      const response = await apiClient.fetch(approvalUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: approval.id, decision, ...(answers ? { answers } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'Approval could not be resolved');
      if (realtimeVoiceApprovalIdRef.current === approval.id) realtimeVoiceApprovalIdRef.current = null;
      setPendingApproval((current) => current?.id === approval.id ? null : current);
      setVoiceApproval((current) => current?.id === approval.id ? null : current);
      if (decision === 'approve_all') setPermissionMode('approve-all');
      return true;
    } catch (error) {
      console.error('Could not resolve approval:', error);
      return false;
    }
  }, [pendingApproval]);

  // Poll the open conversation so new messages from other clients appear.
  // Codex uses a short conditional poll against its provider-owned rollout;
  // other sources retain their configured, slower intervals.
  useEffect(() => {
    if (!reloadConfig) return;
    const { url, ms } = reloadConfig;
    const openRequestId = openChatRequestRef.current;
    const openOwner = activeViewOwnerRef.current;
    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    const refresh = async () => {
      if (cancelled || inFlight || sendingRef.current || openChatAbortRef.current) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const etag = conversationEtagRef.current;
        const response = await apiClient.fetch(url, {
          cache: 'no-store',
          signal: controller.signal,
          headers: etag ? { 'If-None-Match': etag } : undefined,
        });
        if (cancelled || response.status === 304) return;
        if (!response.ok) return;
        const data = await response.json();
        if (
          cancelled
          || data.error
          || sendingRef.current
          || openChatRequestRef.current !== openRequestId
          || !sameConversationViewOwner(activeViewOwnerRef.current, openOwner)
        ) return;
        conversationEtagRef.current = response.headers.get('etag');
        setChatForOwner(openOwner, (current) => mergeConversationRefresh(current, data, current.page?.baseUrl || url));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          // A background refresh is best-effort; the next interval or focus
          // event retries without replacing a readable transcript with an error.
        }
      } finally {
        inFlight = false;
        controller = null;
      }
    };
    // `ms` is the focused cadence; an unfocused or hidden window stretches it
    // and focus/visibility below refresh at once on return.
    let timer: number | null = null;
    const tick = () => {
      timer = window.setTimeout(() => {
        void refresh().finally(() => { if (!cancelled) tick(); });
      }, attentionPollDelay(ms));
    };
    tick();
    const onFocus = () => { void refresh(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      controller?.abort();
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reloadConfig, setChatForOwner]);

  // Stable refs so sendMessage has no stale closures.
  const providerRef = useRef(provider);
  useEffect(() => { providerRef.current = provider; }, [provider]);
  const agentModelByProviderRef = useRef(agentModelByProvider);
  useEffect(() => { agentModelByProviderRef.current = agentModelByProvider; }, [agentModelByProvider]);
  const agentReasoningByProviderRef = useRef(agentReasoningByProvider);
  useEffect(() => { agentReasoningByProviderRef.current = agentReasoningByProvider; }, [agentReasoningByProvider]);
  const agentModelOptionsByProviderRef = useRef(agentModelOptionsByProvider);
  useEffect(() => { agentModelOptionsByProviderRef.current = agentModelOptionsByProvider; }, [agentModelOptionsByProvider]);
  const computerControlEnabledRef = useRef(computerControlEnabled);
  useEffect(() => { computerControlEnabledRef.current = computerControlEnabled; }, [computerControlEnabled]);
  const computerBackendRef = useRef(computerBackend);
  useEffect(() => { computerBackendRef.current = computerBackend; }, [computerBackend]);
  const obsidianEnabledRef = useRef(obsidianEnabled);
  useEffect(() => { obsidianEnabledRef.current = obsidianEnabled; }, [obsidianEnabled]);
  const capforgeEnabledRef = useRef(capforgeEnabled);
  useEffect(() => { capforgeEnabledRef.current = capforgeEnabled; }, [capforgeEnabled]);
  const reaEnabledRef = useRef(reaEnabled);
  useEffect(() => { reaEnabledRef.current = reaEnabled; }, [reaEnabled]);
  const builderEnabledRef = useRef(builderEnabled);
  useEffect(() => { builderEnabledRef.current = builderEnabled; }, [builderEnabled]);
  const refreshRealtimeVoiceTranscript = useCallback(() => {
    const nav = sessionNavRef.current;
    const startKey = activeKeyRef.current;
    if (!nav || !startKey) return;
    const startOwner = activeViewOwnerRef.current;
    const requestId = realtimeVoiceTranscriptRequestRef.current + 1;
    realtimeVoiceTranscriptRequestRef.current = requestId;
    const openRequestId = openChatRequestRef.current;
    const messagesAtRequest = chatRef.current.messages;
    void apiClient.fetch(codexSessionPageUrl(nav.fetchUrl) || nav.fetchUrl, { cache: 'no-store' })
      .then((response) => response.json())
      .then((data) => {
        if (
          activeKeyRef.current !== startKey
          || !sameConversationViewOwner(activeViewOwnerRef.current, startOwner)
          || openChatRequestRef.current !== openRequestId
          || realtimeVoiceTranscriptRequestRef.current !== requestId
          || sendingRef.current
          || data?.error
        ) return;
        setPermissionMode(normalizePermissionMode(data.settings?.permissionMode));
        setPonytailMode(normalizePonytailMode(data.settings?.ponytailMode));
        setComputerControlEnabled(data.settings?.computerControl === true);
        adoptComputerBackend(normalizeComputerBackend(data.settings?.computerBackend));
        setObsidianEnabled(data.settings?.obsidian === true);
        setCapforgeEnabled(data.settings?.capforge === true);
        setReaEnabled(data.settings?.rea === true);
        setBuilderEnabled(data.settings?.cortexBuilder === true);
        pointerContextSetting.load(data.settings);
        setChromeDevToolsTarget(normalizeChromeDevToolsTarget(data.settings?.chromeDevToolsTarget));
        setVoiceNarration(normalizeVoiceNarrationVerbosity(data.settings?.voiceNarration));
        setVoiceMode(normalizeVoiceModePreference(data.settings?.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE));
        setVoiceName(typeof data.settings?.voiceName === 'string' ? data.settings.voiceName : null);
        setVoiceFilter(normalizeVoiceFilterPreset(data.settings?.voiceFilter, DEFAULT_VOICE_FILTER_PRESET));
        setVoicePersona(normalizeRealtimePersona(data.settings?.voicePersona));
        setChatForOwner(startOwner, (current) => (
          // A typed send or another renderer update landed while this voice
          // completion read was in flight. Do not replace its optimistic tail
          // with an older same-text provider turn; the next ordinary poll will
          // reconcile from the newer snapshot.
          isRealtimeTranscriptRefreshCurrent(messagesAtRequest, current.messages)
            ? mergeConversationRefresh(current, data, nav.fetchUrl)
            : current
        ));
        setReviewRefreshToken((tick) => tick + 1);
      })
      .catch(() => {
        // The normal background poll retries a delayed provider transcript.
      });
  }, [setChatForOwner]);

  const adoptRealtimeVoiceThread = useCallback(async (started: RealtimeExecutorThreadStarted): Promise<boolean> => {
    const sourceKey = activeKeyRef.current;
    const sourceOwner = activeViewOwnerRef.current;
    const source = cliSourceForProvider(started.provider);
    const isDraftAdoption = !!sourceKey?.startsWith(`draft:${started.provider}:`);
    const isSubagentContinuation = started.provider === 'codex'
      && !!started.continuationOf
      && sourceKey === `${started.provider}:${source}:${started.slug}:${started.continuationOf}`;
    if (
      (!isDraftAdoption && !isSubagentContinuation)
      || !started.threadId
      || !started.slug
      || !started.cwd
    ) return false;

    const key = `${started.provider}:${source}:${started.slug}:${started.threadId}`;
    const url = `/api/session/${started.slug}/${started.threadId}?provider=${started.provider}`;
    const nav = { sendUrl: url, fetchUrl: url };
    // The event is persistence-gated, but keep the renderer from installing a
    // reload loop if a provider write is visible to the notifier before the
    // session route can read it (or if a future regression emits too early).
    let readable = false;
    let adoptedSessionData: Record<string, any> | null = null;
    for (const delayMs of [0, 100, 250, 500]) {
      if (delayMs) await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      if (!sameConversationViewOwner(activeViewOwnerRef.current, sourceOwner)) return false;
      adoptedSessionData = await apiClient.fetch(url, { cache: 'no-store' })
        .then(async (response) => {
          if (!response.ok) return null;
          const data = await response.json().catch(() => null);
          return data && typeof data === 'object' && !data.error ? data : null;
        })
        .catch(() => null);
      readable = adoptedSessionData !== null;
      if (readable) break;
    }
    if (!readable || !adoptedSessionData || !sameConversationViewOwner(activeViewOwnerRef.current, sourceOwner)) return false;
    const current = chatRef.current;
    const nextChat = {
      ...current,
      meta: started.provider === 'claude'
        ? started.threadId
        : `${providerLabel(started.provider)} · ${started.threadId}`,
      cwd: started.cwd,
      source,
      loading: false,
      error: null,
      retryUrl: url,
      composerInitialText: undefined,
      composerInitialFiles: undefined,
      draftImportSummary: undefined,
    };

    // Adopt in place instead of calling openChat(): changing focus/open state
    // through the normal navigation path would tear down the WebRTC call that
    // just minted this canonical thread.
    if (!replaceConversationView(key, nextChat, { sourceOwner, tail: 'move' })) return false;
    sessionNavRef.current = nav;
    markComposerAdoption(key);
    setProvider(started.provider);
    replaceSessionNav(nav);
    const pagedUrl = codexSessionPageUrl(url);
    setReloadConfig(pagedUrl ? { url: pagedUrl, ms: CODEX_TRANSCRIPT_POLL_MS } : null);
    setDraftSendEnabled(false);
    draftSendRef.current = null;
    setDraftCwdEditable(false);
    // The draft call already migrated its settings to this canonical id. Apply
    // that same snapshot during adoption so a previous session's renderer state
    // cannot briefly retarget the active call's personality/audio treatment.
    setPermissionMode(normalizePermissionMode(adoptedSessionData.settings?.permissionMode));
    setPonytailMode(normalizePonytailMode(adoptedSessionData.settings?.ponytailMode));
    setComputerControlEnabled(adoptedSessionData.settings?.computerControl === true);
    adoptComputerBackend(normalizeComputerBackend(adoptedSessionData.settings?.computerBackend));
    setObsidianEnabled(adoptedSessionData.settings?.obsidian === true);
    setCapforgeEnabled(adoptedSessionData.settings?.capforge === true);
    setReaEnabled(adoptedSessionData.settings?.rea === true);
    setVoiceNarration(normalizeVoiceNarrationVerbosity(adoptedSessionData.settings?.voiceNarration));
    setVoiceMode(normalizeVoiceModePreference(adoptedSessionData.settings?.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE));
    setVoiceName(typeof adoptedSessionData.settings?.voiceName === 'string' ? adoptedSessionData.settings.voiceName : null);
    setVoiceFilter(normalizeVoiceFilterPreset(adoptedSessionData.settings?.voiceFilter, DEFAULT_VOICE_FILTER_PRESET));
    setVoicePersona(normalizeRealtimePersona(adoptedSessionData.settings?.voicePersona));
    setGoalByKey((currentGoals) => ({ ...currentGoals, [key]: null }));
    lastOpenChatByProviderRef.current[started.provider] = {
      key,
      base: {
        title: nextChat.title,
        meta: nextChat.meta,
        cwd: started.cwd,
        source,
        url,
        sendUrl: url,
      },
    };
    setProjectsRefreshNonce((value) => value + 1);
    return true;
  }, [markComposerAdoption, replaceConversationView, replaceSessionNav]);
  // Latest rendered messages, so a streaming send can read the structured history
  // it should overlay the live DOM tail onto without closing over stale state.
  // Auto-reload the open local session when a Cortex Reflex run targets it.
  // The subscriber processes resume events out of band (no client round-trip),
  // so poll its latest event and, when it targets the session we're viewing,
  // expose an externally-owned busy state and pull the transcript when it lands.
  useRemoteResumeSync({ activeKeyRef, activeViewOwnerRef, sessionNavRef, sendPreparingRef, sendingRef,
    remoteResumeObservationRef, setRemoteResumeObservation, setChatForOwner, mergeConversationRefresh });

  const sendMessage = useCallback(async (text: string, files?: File[], options?: VoiceTurnOptions) => {
    handoffEventRef.current = null;
    setPendingHandoff(null);
    agentRename.reset();
    const nav = sessionNavRef.current;
    if (!nav) return;
    const { sendUrl, fetchUrl } = nav;
    const isClaude = sendUrl.startsWith('/api/claude/conversation/');
    // ChatGPT-web send goes through the direct Android backend bridge.
    const isCodexWeb = sendUrl.startsWith('/api/codex/conversation/');
    const isGeminiWeb = sendUrl.startsWith('/api/gemini/conversation/');
    const isGrokWeb = sendUrl.startsWith('/api/grok/conversation/');
    const isBrowserWeb = isGeminiWeb || isGrokWeb;
    const isLocalCli = !isClaude && !isCodexWeb && !isBrowserWeb;
    const localProvider = isLocalCli ? providerFromLocalSendUrl(sendUrl, providerRef.current) : providerRef.current;
    if (isLocalCli && agentConfigSavePendingRef.current[localProvider]) {
      throw new Error('Wait for the model setting to finish saving, then send your message.');
    }
    const startKey = activeKeyRef.current;
    const startOwner = activeViewOwnerRef.current;
    const startNavigationEpoch = openChatRequestRef.current;
    const localIds = isLocalCli ? localSessionIdsFromSendUrl(sendUrl) : null;
    const observedRemoteResume = remoteResumeObservationRef.current;
    if (
      localIds
      && observedRemoteResume?.sessionId === localIds.sessionId
      && (!observedRemoteResume.provider || observedRemoteResume.provider === localProvider)
    ) {
      throw Object.assign(
        new Error('This session is already running through Cortex Reflex. Wait for it to finish before sending another message.'),
        { code: 'session_turn_in_progress' },
      );
    }
    const sendLease = messageSendGateRef.current!.tryAcquire('existing', startKey);
    // Throw rather than return: a silent return reads as delivered and the
    // composer would drop the draft.
    if (!sendLease) {
      throw Object.assign(new Error('A message is still being sent here. Send this one when it finishes.'), {
        code: 'session_turn_in_progress',
      });
    }
    // False once the user opened another conversation while this send was
    // still in flight; it then must not touch that view's shared state.
    const ownsView = () => messageSendGateRef.current!.owns(sendLease);
    const endPreparation = () => {
      if (!ownsView()) return;
      sendPreparingRef.current = false;
      setSendPreparing(false);
    };
    const sendTargetStillActive = () => (
      activeKeyRef.current === startKey
      && sameConversationViewOwner(activeViewOwnerRef.current, startOwner)
      && openChatRequestRef.current === startNavigationEpoch
      && sessionNavRef.current?.sendUrl === sendUrl
    );
    try {
    const voiceTurn = isLocalCli && isVoiceTurnOptions(options);
    const voiceLanguage = voiceTurn ? options.language : 'en';
    const voiceNarration = voiceTurn ? normalizeVoiceNarrationVerbosity(options.narration) : 'normal';
    const voiceTurnPlayback = voiceTurn
      ? new LocalVoiceTurnPlayback({ language: voiceLanguage, narration: voiceNarration, onReply: options.onReply })
      : null;
    if (isBrowserWeb && files?.length) {
      throw new Error('Attachments are not supported in Gemini or Grok web conversations yet.');
    }
    if (
      isLocalCli
      && supportsExternalTranscriptObservation(localProvider)
      && chatRef.current.providerTurnActive === true
    ) {
      throw Object.assign(new Error(externalSessionActiveMessage(localProvider)), {
        code: EXTERNAL_SESSION_ACTIVE_CODE,
      });
    }
    if (isLocalCli && canOpenMcpCommand(localProvider, text) && !files?.length) {
      setMcpModalInitialView(mcpManagerViewForCommand(text));
      setMcpModalOpen(true);
      return;
    }
    const memoryKey = startKey || sendUrl;
    // The remembered opening preview predates this message. Reopening the chat
    // mid-turn must not paint the running turn under the previous reply.
    forgetSessionOpenPreview(fetchUrl);
    const optimisticMessage = { ...localPreviewMessage(text, files ?? []), voice: false };
    const replaceOptimisticMessage = (replacement?: ChatMessage) => {
      if (!sendTargetStillActive()) return;
      setChatForOwner(startOwner, (current) => {
        if (!sendTargetStillActive()) return current;
        const index = current.messages?.indexOf(optimisticMessage) ?? -1;
        if (index < 0 || !current.messages) return current;
        const messages = current.messages.slice();
        if (replacement) {
          bridgeLocalPreview(optimisticMessage, replacement);
          messages[index] = replacement;
        }
        else messages.splice(index, 1);
        return { ...current, messages };
      });
    };
    setChatForOwner(startOwner, (current) => sendTargetStillActive()
      ? {
          ...current,
          messages: [...(current.messages ?? []), optimisticMessage],
          turnLimit: undefined,
          // A new local send supersedes the previous send's failure; its error card
          // replaces the whole transcript, so leaving it would hide this turn. A
          // failed session load is not a send failure and keeps its recovery card.
          ...(isLocalCli && current.error && !current.sessionLoadError
            ? { error: null, errorCode: undefined, diagnosticIncident: undefined }
            : {}),
        }
      : current);
    sendPreparingRef.current = true;
    sendPrepStopRequestedRef.current = false;
    setSendPreparing(true);
    // Stop during preparation: drop the bubble before anything is delivered and
    // let the composer take the draft back.
    const abandonIfStopRequested = () => {
      if (stoppedDetachedSendTokenRef.current === sendLease.token) {
        stoppedDetachedSendTokenRef.current = null;
      } else {
        if (!sendPrepStopRequestedRef.current || !ownsView()) return;
        sendPrepStopRequestedRef.current = false;
      }
      replaceOptimisticMessage();
      endPreparation();
      throw Object.assign(new Error('Stopped before the message was sent.'), { code: SEND_STOPPED_BEFORE_DELIVERY_CODE });
    };
    let browserContext: BrowserPromptContext;
    try {
      browserContext = isLocalCli
        ? await prepareBrowserContextForSend(memoryKey, text, { spoken: voiceTurn })
        : ({ prompt: text, attached: false } satisfies BrowserPromptContext);
      // Sidebar navigation can replace the visible owner while preparation is
      // running. Delivery still targets the captured URL, but renderer-only
      // context state must stay with the chat that initiated it.
      if (sendTargetStillActive() && browserContext.snapshot) {
        updateBrowserContextFromSnapshot(browserContext.snapshot);
        setBrowserOpen(true);
      }
    } catch (value) {
      replaceOptimisticMessage();
      endPreparation();
      if (!ownsView()) {
        returnUndeliveredDraft(startKey, text, !!files?.length, value);
        return;
      }
      throw value;
    }
    abandonIfStopRequested();
    const promptText = browserContext.prompt;
    const browserMemory = isLocalCli
      ? mergeHiddenMemory(
          browserContext.browserMemory,
          computerMacroContextRef.current?.promptMemory,
        )
      : undefined;

    // Persist any attachments first, then build the request body. Throwing here
    // keeps the composer intact for a retry. Delivery differs by source:
    //  • Claude.ai chats run remotely, so the file is uploaded to Claude.ai's
    //    file API and attached to the completion by uuid.
    //  • ChatGPT-web chats upload to ChatGPT and attach the returned file ids.
    //  • Local CLI sessions read the filesystem, so the file is saved inside the
    //    session's working directory and its path appended to the prompt.
    let bubbleAttachments: { name: string; imageUrl?: string }[] = [];
    // Voice turns carry the chat's selection too; the server's voice model
    // policy decides whether to keep it or use the low-latency voice model.
    const localAgentPayload = isLocalCli
      ? agentTurnPayload(
        localProvider,
        agentModelByProviderRef.current,
        agentReasoningByProviderRef.current,
        agentModelOptionsByProviderRef.current,
      )
      : {};
    let postBody: Record<string, unknown> = {
      message: promptText,
      ...(browserMemory ? { browserMemory } : {}),
      ...(browserContext.withheldContextMemory ? { heldBrowserMemory: browserContext.withheldContextMemory } : {}),
      ...(browserContext.workspaceOwner ? { browserWorkspaceOwner: browserContext.workspaceOwner } : {}),
      ...localAgentPayload,
      ...(isLocalCli ? { surface: 'cortex-window' } : {}),
      // A voice call that speaks its own replies sends an ordinary message.
      ...(voiceTurn && !options.onReply ? {
        voice: true,
        voiceSpoken: options.voiceSpoken !== false,
        voiceLanguage,
        voiceNarration,
        ...(options.interruptedHeardPrefix ? { voiceInterruptedHeardPrefix: options.interruptedHeardPrefix } : {}),
      } : {}),
    };

    try {
      if (files?.length) {
        const form = new FormData();
        files.forEach((f) => form.append('files', f, f.name));

        if (isClaude) {
          const res = await apiClient.fetch('/api/claude/upload', { method: 'POST', body: form });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.error) throw new Error(data.error || 'Upload failed');
          const uploaded = data.files as { uuid: string; name: string }[];
          bubbleAttachments = uploaded.map((f, index) => ({
            name: f.name,
            ...(isImageFile(files[index]) ? { imageUrl: `/api/claude/file/${f.uuid}` } : {}),
          }));
          postBody = { message: promptText, files: uploaded.map((f) => f.uuid), ...(browserMemory ? { browserMemory } : {}) };
        } else if (isCodexWeb) {
          const res = await apiClient.fetch('/api/codex/upload', { method: 'POST', body: form });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.error) throw new Error(data.error || 'Upload failed');
          const uploaded = data.files as CodexUploadedFile[];
          bubbleAttachments = uploaded.map((f) => ({
            name: f.name,
            ...(f.isImage ? { imageUrl: `/api/codex/file/${f.fileId}` } : {}),
          }));
          // The conversation POST forwards these (by file_id) to codex_send.py.
          postBody = { message: promptText, attachments: uploaded };
        } else {
          // sendUrl for local sessions is /api/session/<slug>/<sessionId>; the slug
          // lets the server resolve the cwd to store the file in.
          const slug = sendUrl.match(/^\/api\/session\/([^/]+)\//)?.[1];
          if (slug) form.append('slug', decodeURIComponent(slug));
          const res = await apiClient.fetch('/api/uploads', { method: 'POST', body: form });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.error) throw new Error(data.error || 'Upload failed');
          const uploaded = data.files as UploadedFile[];
          bubbleAttachments = uploaded.map((f) => ({
            name: f.name,
            ...(f.isImage ? { imageUrl: `/api/local-file?path=${encodeURIComponent(f.path)}` } : {}),
          }));
          // The route builds the prompt and allowlists the Read tool; send paths.
          postBody = {
            message: promptText,
            attachments: uploaded.map((a) => a.path),
            ...(browserMemory ? { browserMemory } : {}),
            ...(browserContext.withheldContextMemory ? { heldBrowserMemory: browserContext.withheldContextMemory } : {}),
            ...(browserContext.workspaceOwner ? { browserWorkspaceOwner: browserContext.workspaceOwner } : {}),
            ...localAgentPayload,
            surface: 'cortex-window',
            // A voice call that speaks its own replies sends an ordinary message.
            ...(voiceTurn && !options.onReply ? {
              voice: true,
              voiceSpoken: options.voiceSpoken !== false,
              voiceLanguage,
              voiceNarration,
              ...(options.interruptedHeardPrefix ? { voiceInterruptedHeardPrefix: options.interruptedHeardPrefix } : {}),
            } : {}),
          };
        }
      }
    } catch (value) {
      replaceOptimisticMessage();
      endPreparation();
      if (!ownsView()) {
        returnUndeliveredDraft(startKey, text, !!files?.length, value);
        return;
      }
      throw value;
    }
    abandonIfStopRequested();

    const sendHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(localProvider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}),
    };
    if (!ownsView()) {
      try {
        await deliverDetachedSend(sendUrl, { headers: sendHeaders, body: JSON.stringify(postBody) }, isLocalCli);
      } catch (detachedError) {
        returnUndeliveredDraft(startKey, text, !!files?.length, detachedError);
        return;
      }
      if (isLocalCli) noteBrowserMemorySent(memoryKey, browserContext);
      return;
    }

    endPreparation();
    sendingRef.current = true;
    if (sendTargetStillActive()) {
      setResponding(true);
      setStreamingReply(false);
      setSteeringState('idle');
      setSteeringError(null);
      setGoalLiveStatus(null);
      clearUsageLimitRuntimeWait();
    }

    const sentMessage = { ...sentAttachmentMessage(text, bubbleAttachments), voice: false };
    // Keep the provider reconciliation key independent of how the bubble renders images.
    const bubbleText = [text, ...bubbleAttachments.map(({ name }) => `📎 ${name}`)].filter(Boolean).join('\n');
    const browserRecoveryKey = startKey || sendUrl;
    const browserWebPriorUserCount = isBrowserWeb
      ? (chatRef.current.messages ?? []).filter((message) => message.role === 'user').length
      : 0;

    replaceOptimisticMessage(sentMessage);

    // Local CLI and ChatGPT-web sends stream the reply as NDJSON; Claude.ai
    // still returns a single JSON blob.
    const controller = new AbortController();
    streamAbortRef.current = controller;
    // Local CLI turns can be hard-stopped: the route publishes a turnId mid-stream
    // (captured below) that Stop POSTs to the interrupt endpoint. Web sends have no
    // such endpoint, so Stop for them only aborts the local stream.
    const streamControl: ActiveStreamControl | null = isLocalCli
      ? {
          interruptUrl: sendUrl.replace(/([?#].*)?$/, '/interrupt$1'),
          steerUrl: sendUrl.replace(/([?#].*)?$/, '/steer$1'),
          turnId: null,
          provider: localProvider,
          startKey,
          sendToken: sendLease.token,
        }
      : null;
    streamControlRef.current = streamControl;

    // Appends a row to the active session's transcript, but only while its
    // session is still the open one — a switch mid-stream must not bleed content
    // into the session the user moved to.
    const appendMessage = (msg: ChatMessage) => {
      if (!sendTargetStillActive()) return;
      setChatForOwner(startOwner, (c) => sendTargetStillActive()
        ? { ...c, messages: [...(c.messages ?? []), msg] }
        : c);
    };
    // Overwrites the text of the last row — the current streaming text bubble.
    // Skips tool rows so a late reveal tick can't bleed text into a tool bubble.
    const setLastText = (full: string) => {
      if (!sendTargetStillActive()) return;
      setChatForOwner(startOwner, (c) => {
        if (!sendTargetStillActive() || !c.messages?.length) return c;
        const msgs = c.messages.slice();
        const last = msgs.length - 1;
        if (msgs[last].role !== 'assistant' || msgs[last].toolUses?.length) return c;
        msgs[last] = { ...msgs[last], text: full };
        return { ...c, messages: msgs };
      });
    };

    let sendSucceeded = false;
    // Set when the route parked this turn on a usage-limit wait: the send
    // ends as done and the view follows the wait through runtime polling.
    let parkedUsageLimit: unknown = null;
    let turnAccepted = false;
    let turnAnswered = false;
    let turnConflictFailure: Error | null = null;
    let browserSendFailure: any = null;
    let browserCanonicalOutcome: 'accepted' | 'uncertain' = 'uncertain';
    try {
      // Sending is the user's intent to continue: undo a DeskDive pause caused
      // by moving the mouse between turns (never a user-chosen stop).
      if (isLocalCli && localIds) await resumePausedDeskDive({ provider: localProvider, sessionId: localIds.sessionId });
      const res = await apiClient.fetch(sendUrl, {
        method: 'POST',
        headers: sendHeaders,
        body: JSON.stringify(postBody),
        signal: controller.signal,
      });

      if (isLocalCli) {
        // Stream the turn live through the shared renderer: text grows the current
        // assistant bubble (smooth typewriter) while tool calls and reasoning
        // append their own rows in order. Approval / error / auth_required are
        // handled here because they steer this send's own control flow.
        const renderer = createLocalTurnRenderer(startKey, !voiceTurn, sendTargetStillActive);
        activeTurnRendererRef.current = { startKey, renderer };
        // Stage 1 (plans/cortex-chat-hud): run the new shared reducer in
        // parallel with the inline dispatch below, never as its replacement.
        // It never drives rendering and its errors are swallowed — this is
        // strictly an observability shadow while the reducer is soaked
        // against real traffic before any cutover is considered.
        let shadowReducerState: SessionStreamState | null =
          process.env.NODE_ENV !== 'production' ? createInitialSessionStreamState() : null;
        let shadowObservedTerminal: 'done' | 'stopped' | null = null;
        try {
          await readNdjson(res, (msg) => {
            if (isSessionHandoffEvent(msg)) {
              handoffEventRef.current = msg;
              return;
            }
            if (handleComposerRequestEvent(msg)) return;
            if (agentRename.handleStreamEvent(msg, localIds ? {
              provider: localProvider,
              slug: localIds.slug,
              sessionId: localIds.sessionId,
              key: startKey || `${localProvider}:local:${localIds.slug}:${localIds.sessionId}`,
              title: chatRef.current.title,
            } : null)) return;
            if (marksTurnAccepted(msg)) {
              turnAccepted = true;
              // The user opened another chat: an accepted turn has nothing left to tell this view.
              if (!sendTargetStillActive()) {
                controller.abort();
                return;
              }
            }
            if (shadowReducerState) {
              try {
                shadowReducerState = applySessionStreamEvent(shadowReducerState, msg, sendUrl).state;
              } catch (shadowErr) {
                console.warn('[chat-hud] session-stream-reducer threw on event', msg?.type, shadowErr);
                shadowReducerState = null;
              }
            }
            if (msg.type === 'turn') {
              // The interrupt key for the Stop button — makes a hard stop possible.
              // This send's own control, so a Stop deferred before a switch still lands.
              const control = streamControl;
              if (control && typeof msg.turnId === 'string') {
                control.turnId = msg.turnId;
                // Stop was pressed before this id arrived: interrupt now.
                if (pendingTurnStopTokenRef.current === control.sendToken) {
                  pendingTurnStopTokenRef.current = null;
                  postTurnInterrupt(control);
                  controller.abort();
                }
              }
            } else if (msg.type === 'steer_applied' && typeof msg.clientMessageId === 'string') {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              const steering = pendingSteerSubmissionsRef.current.get(msg.clientMessageId);
              if (steering) renderer.interjectUserMessage({ ...steering, clientMessageId: msg.clientMessageId });
              appliedSteerIdsRef.current.add(msg.clientMessageId);
              renderer.beginAssistantAfterSteer(msg.clientMessageId);
              pendingSteerSubmissionsRef.current.delete(msg.clientMessageId);
              setSteeringState('idle');
              setSteeringError(null);
            } else if (msg.type === 'steer_error') {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              if (typeof msg.clientMessageId === 'string') pendingSteerSubmissionsRef.current.delete(msg.clientMessageId);
              setSteeringState('idle');
              setSteeringError(typeof msg.error === 'string' ? msg.error : 'Could not steer the active response.');
            } else if (msg.type === 'stopped') {
              handoffEventRef.current = null;
              setPendingHandoff(null);
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              // User-initiated stop acknowledged; end the read cleanly.
              shadowObservedTerminal = 'stopped';
            } else if (msg.type === 'approval') {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              const questions = msg.kind === 'question'
                ? parseAskUserQuestions({ questions: msg.questions }) ?? undefined
                : undefined;
              const approval: PendingApproval = {
                id: String(msg.id || ''),
                url: sendUrl,
                kind: msg.kind === 'question' && questions ? 'question' : msg.kind === 'file' ? 'file' : msg.kind === 'tool' ? 'tool' : msg.kind === 'plan' ? 'plan' : 'command',
                title: String(msg.title || ui('approvalRequested')),
                command: typeof msg.command === 'string' ? msg.command : undefined,
                cwd: typeof msg.cwd === 'string' ? msg.cwd : undefined,
                reason: typeof msg.reason === 'string' ? msg.reason : undefined,
                body: typeof msg.body === 'string' ? msg.body : undefined,
                questions,
                availableDecisions: Array.isArray(msg.availableDecisions)
                  ? msg.availableDecisions.filter((decision: unknown): decision is ApprovalUiDecision => (
                    decision === 'allow' || decision === 'allow_always' || decision === 'approve_all' || decision === 'allow_session_injections'
                    || decision === 'deny' || decision === 'reply_in_chat'
                  ))
                  : undefined,
              };
              setPendingApproval(approval);
              if (options?.onApproval) options.onApproval();
              else if (voiceTurn && isVoiceEligibleApproval(approval)) announceVoiceApproval(approval, voiceLanguage);
            } else if (msg.type === 'approval_resolved') {
              // Decided elsewhere or withdrawn because its requester stopped waiting.
              const resolvedId = String(msg.id || '');
              setPendingApproval((current) => current?.id === resolvedId ? null : current);
              setVoiceApproval((current) => current?.id === resolvedId ? null : current);
            } else if (msg.type === 'done') {
              if (handoffEventRef.current && localIds) {
                setPendingHandoff({ event: handoffEventRef.current, source: {
                  provider: localProvider, slug: localIds.slug, sessionId: localIds.sessionId,
                  title: chatRef.current.title,
                } });
                handoffEventRef.current = null;
              }
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              renderer.complete(typeof msg.reply === 'string' ? msg.reply : '', msg.model);
              if (msg.usageLimit) parkedUsageLimit = msg.usageLimit;
              shadowObservedTerminal = 'done';
            } else if (msg.type === 'error') {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              throw Object.assign(new Error(msg.error || 'Send failed'), {
                code: typeof msg.code === 'string' ? msg.code : undefined,
                diagnosticContext: msg.diagnosticContext,
              });
            } else if (msg.type === 'auth_required') {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              throw Object.assign(new Error(msg.error || 'Claude CLI login required'), {
                code: typeof msg.code === 'string' ? msg.code : CLAUDE_CLI_LOGIN_REQUIRED_CODE,
                loginCommand: typeof msg.loginCommand === 'string' ? msg.loginCommand : undefined,
              });
            } else {
              voiceTurnPlayback?.markVoiceEngineEvent(msg);
              if (msg.type === 'delta' || msg.type === 'tool') turnAnswered = true;
              renderer.handle(msg);
            }
          });
          await renderer.finish();
          if (shadowReducerState && shadowObservedTerminal && shadowReducerState.terminal.kind !== shadowObservedTerminal) {
            // Divergence is logged, never thrown — the inline path above stays authoritative
            // until Stage 1's soak proves the reducer matches it across real traffic.
            const w = globalThis as { __cortexChatHudReducerDivergence?: number };
            w.__cortexChatHudReducerDivergence = (w.__cortexChatHudReducerDivergence ?? 0) + 1;
            console.warn(
              '[chat-hud] session-stream-reducer divergence: observed',
              shadowObservedTerminal,
              'reducer produced',
              shadowReducerState.terminal.kind,
            );
          }
          await voiceTurnPlayback?.finish();
          sendSucceeded = true;
        } catch (streamErr) {
          renderer.cancel();
          throw streamErr;
        } finally {
          if (activeTurnRendererRef.current?.renderer === renderer) activeTurnRendererRef.current = null;
        }
      } else {
        // Web sends use NDJSON. Claude.ai and ChatGPT can stream text deltas;
        // Gemini and Grok return a canonical conversation in their final event
        // after Electron confirms the provider-owned transcript.
        const reveal = createReveal(setLastText);
        let opened = false;
        let sawDone = false;
        let finalReply: string | null = null;
        let canonicalConversation: any = null;
        const ensureBubble = () => {
          if (opened) return;
          appendMessage({ role: 'assistant', text: '', timestamp: new Date().toISOString() });
          opened = true;
        };
        try {
          await readNdjson(res, (msg) => {
            if (msg.type === 'delta' && msg.text) {
              setStreamingReply(true);
              ensureBubble();
              reveal.push(msg.text);
            } else if (msg.type === 'done') {
              sawDone = true;
              const final = typeof msg.reply === 'string' ? msg.reply : msg.text;
              if (typeof final === 'string') finalReply = final;
              if (msg.conversation && typeof msg.conversation === 'object') {
                canonicalConversation = msg.conversation;
              }
            } else if (msg.type === 'error') {
              throw new Error(msg.error || 'Send failed');
            }
          });
          if (isBrowserWeb && (
            !sawDone
            || !canonicalConversation
            || !Array.isArray(canonicalConversation.messages)
          )) {
            throw Object.assign(
              new Error('The provider response ended before Cortex received a canonical conversation.'),
              { code: 'WEB_HISTORY_PROTOCOL_CHANGED' },
            );
          }
          await reveal.finish();
          // Snap to the exact final text (trailing whitespace / stray sentinels
          // the incremental deltas didn't trim).
          if (finalReply) {
            ensureBubble();
            setLastText(finalReply);
          }
          if (canonicalConversation && sendTargetStillActive()) {
            const canonical = canonicalConversation;
            setChatForOwner(startOwner, (current) => {
              if (!sendTargetStillActive()) return current;
              const messages = Array.isArray(canonical.messages)
                ? retainLatestSubmittedImages(current.messages, canonical.messages)
                : current.messages;
              return {
                ...current,
                title: canonical.title || current.title,
                messages,
                warnings: Array.isArray(canonical.warnings) ? canonical.warnings : undefined,
                error: null,
                errorCode: undefined,
                actionUrl: undefined,
              };
            });
          }
          sendSucceeded = true;
          if (isCodexWeb) {
            // Videos, maps and widgets arrive only with the stored turn.
            void readChatGptInlineReply(sendUrl.split('/').pop()!, text, controller.signal).then((rich) => {
              if (rich) setChatForOwner(startOwner, (current) => ({ ...current, messages: attachChatGptInlineReply(current.messages, rich) }));
            });
          }
        } catch (streamErr) {
          reveal.cancel();
          throw streamErr;
        }
      }
    } catch (e: any) {
      voiceTurnPlayback?.cancel();
      // Local/streaming sources preserve their existing switch-away behavior.
      // A browser-web request may already have reached the provider when its
      // local fetch is aborted, so retain an uncertain recovery for that old
      // conversation instead of silently losing the submitted text.
      if (e?.name === 'AbortError') {
        if (!isBrowserWeb) return;
        browserSendFailure = new Error('Message delivery was interrupted before Cortex could confirm it.');
      } else {
        if (sendTargetStillActive()) {
          const turnConflictRejected = e?.code === CODEX_EXTERNAL_TURN_ACTIVE_CODE
            || e?.code === EXTERNAL_SESSION_ACTIVE_CODE
            || e?.code === 'session_turn_in_progress'
            || e?.code === CODEX_THREAD_WRITER_CONFLICT_CODE
            // A full disk before the turn started is handed back to the composer (draft kept,
            // translated notice) instead of a raw error block the AI cannot fix.
            || (!isBrowserWeb && !turnAccepted && isDiskFullError(e))
            // Likewise a folder macOS blocks: the composer keeps the draft and the banner explains.
            || (!isBrowserWeb && !turnAccepted && isFolderAccessDeniedError(e));
          if (turnConflictRejected) turnConflictFailure = e;
          const claudeLoginRequired = isClaudeCliLoginRequired(e);
          const codexLoginRequired = isCodexCliLoginRequired(e);
          const apiKeyAttention = isProviderApiKeyInvalid(e) && (provider === 'claude' || provider === 'codex') ? provider : null;
          const antigravityLoginRequired = isAntigravityCliLoginRequired(e);
          const antigravityInstallMissing = isAntigravityCliNotInstalled(e);
          const grokLoginRequired = isGrokCliLoginRequired(e);
          const grokInstallMissing = isGrokCliNotInstalled(e);
          const kimiLoginRequired = isKimiCliLoginRequired(e);
          const kimiInstallMissing = isKimiCliNotInstalled(e);
          const kimiPurchaseRequired = isKimiCliPurchaseRequired(e);
          setClaudeCliLoginRequired(claudeLoginRequired);
          setCodexCliLoginRequired(codexLoginRequired);
          setProviderApiKeyAttention(apiKeyAttention);
          setAntigravityCliLoginRequired(antigravityLoginRequired);
          setGrokCliLoginRequired(grokLoginRequired);
          setKimiCliLoginRequired(kimiLoginRequired || kimiPurchaseRequired);
          if (antigravityInstallMissing) {
            setAntigravityCliStatus({
              loggedIn: false,
              installed: false,
              error: e?.message || 'Antigravity CLI (agy) is not installed.',
            });
          }
          if (grokInstallMissing) {
            setGrokCliStatus({ loggedIn: false, installed: false, error: e?.message || 'Grok Build CLI is not installed.' });
          }
          if (kimiInstallMissing) {
            setKimiCliStatus({ loggedIn: false, installed: false, error: e?.message || 'Kimi Code CLI is not installed.' });
          }
          if (kimiPurchaseRequired) {
            setKimiCliStatus({ loggedIn: false, installed: true, purchaseRequired: true, error: e?.message || 'Kimi Code requires an active paid plan.' });
          }
          const setupRequired = !!apiKeyAttention || claudeLoginRequired || codexLoginRequired || antigravityLoginRequired || antigravityInstallMissing || grokLoginRequired || grokInstallMissing || kimiLoginRequired || kimiInstallMissing || kimiPurchaseRequired;
          setChatForOwner(startOwner, (c) => {
            if (!sendTargetStillActive()) return c;
            let messages = c.messages;
            if (turnConflictRejected && messages?.length) {
              const last = messages[messages.length - 1];
              if (last.role === 'user' && last.text === sentMessage.text) messages = messages.slice(0, -1);
            }
            // A context or capacity limit keeps the transcript and offers a next step under it.
            if (isLocalCli && isTurnLimitCode(e?.code)) {
              return { ...c, messages, error: null, errorCode: undefined, turnLimit: { code: e.code, message: e.message, text, files, answered: turnAnswered } };
            }
            return {
              ...c,
              messages,
              error: setupRequired || turnConflictRejected ? null : e?.message || 'Send failed',
              errorCode: typeof e?.code === 'string'
                ? e.code
                : isBrowserWeb ? c.errorCode : undefined,
              diagnosticIncident: normalizeFeatureIncident(e?.diagnosticContext) ?? undefined,
              actionUrl: isBrowserWeb && typeof e?.actionUrl === 'string' ? e.actionUrl : c.actionUrl,
            };
          });
        } else if (!isBrowserWeb && !turnAccepted) {
          returnUndeliveredDraft(startKey, text, !!files?.length, e);
        }
        // Decide whether ChatInput should restore the draft only after the
        // canonical reread in `finally`; a timeout may still have been accepted.
        if (isBrowserWeb) browserSendFailure = e;
      }
    } finally {
      if (isLocalCli && sendSucceeded) noteBrowserMemorySent(memoryKey, browserContext);
      if (streamAbortRef.current === controller) streamAbortRef.current = null;
      if (streamControlRef.current?.sendToken === sendLease.token) streamControlRef.current = null;
      if (messageSendGateRef.current!.owns(sendLease)) {
        pendingSteerSubmissionsRef.current.clear();
        appendedSteerRowsRef.current.clear();
        appliedSteerIdsRef.current.clear();
        sendingRef.current = false;
        if (sendTargetStillActive()) {
          setResponding(false);
          setStreamingReply(false);
          setSteeringState('idle');
          setPendingApproval(null);
          setVoiceApproval(null);
          if (isLocalCli) setReviewRefreshToken((tick) => tick + 1);
        }
      }
      // Reconcile with the stored transcript so timestamps/threading are exact,
      // but only if we're still on the session we sent from. Guard against the
      // backend read lagging the just-sent turn: never let it shrink the view
      // below what we already show.
      if (sendTargetStillActive()) {
        try {
          const res = await apiClient.fetch(codexSessionPageUrl(fetchUrl) || fetchUrl);
          const data = await res.json().catch(() => ({}));
          if (!data.error && sendTargetStillActive()) {
            const incoming: ChatMessage[] | undefined = data.messages;
            if (isBrowserWeb && browserSendFailure && Array.isArray(incoming)) {
              const canonicalUsers = incoming.filter((message) => message.role === 'user');
              const matchingNewTurn = canonicalUsers
                .slice(browserWebPriorUserCount)
                .some((message) => message.text.trim() === bubbleText.trim());
              browserCanonicalOutcome = matchingNewTurn
                ? 'accepted'
                // A provider timeout can surface before its late turn, even
                // when this first reread is unchanged. Different text may also
                // be provider-normalized. Only a matching canonical turn is an
                // automatic resolution; every other result needs user review.
                : 'uncertain';
            }
            setPermissionMode(normalizePermissionMode(data.settings?.permissionMode));
            setPonytailMode(normalizePonytailMode(data.settings?.ponytailMode));
            setComputerControlEnabled(data.settings?.computerControl === true);
            adoptComputerBackend(normalizeComputerBackend(data.settings?.computerBackend));
            setObsidianEnabled(data.settings?.obsidian === true);
            setCapforgeEnabled(data.settings?.capforge === true);
            setReaEnabled(data.settings?.rea === true);
        setBuilderEnabled(data.settings?.cortexBuilder === true);
        pointerContextSetting.load(data.settings);
        setChromeDevToolsTarget(normalizeChromeDevToolsTarget(data.settings?.chromeDevToolsTarget));
            setVoiceNarration(normalizeVoiceNarrationVerbosity(data.settings?.voiceNarration));
            setVoiceMode(normalizeVoiceModePreference(data.settings?.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE));
            setVoiceName(typeof data.settings?.voiceName === 'string' ? data.settings.voiceName : null);
            setVoiceFilter(normalizeVoiceFilterPreset(data.settings?.voiceFilter, DEFAULT_VOICE_FILTER_PRESET));
            setVoicePersona(normalizeRealtimePersona(data.settings?.voicePersona));
            setChatForOwner(startOwner, (c) => {
              if (!sendTargetStillActive()) return c;
              if (sessionPagePayload(data)) {
                return mergeConversationRefresh(c, data, fetchUrl);
              }
              const reconciled = incoming && c.messages && incoming.length < c.messages.length && !isBrowserWeb && localProvider !== 'grok'
                ? c.messages
                : incoming || c.messages;
              return {
                ...c,
                title: data.title || c.title,
                error: browserCanonicalOutcome === 'accepted' ? null : c.error,
                errorCode: browserCanonicalOutcome === 'accepted' ? undefined : c.errorCode,
                actionUrl: browserCanonicalOutcome === 'accepted' ? undefined : c.actionUrl,
                messages: preserveAssistantMetadata(reconciled, c.messages),
              };
            });
          }
        } catch {}
      }
    }
    if (parkedUsageLimit && sendTargetStillActive() && startKey) {
      restoreUsageLimitWait(startKey, sendUrl, parkedUsageLimit);
    }
    // Both conflicts mean another writer owns the durable session. Reject back
    // to ChatInput after removing only this optimistic row so its submitted
    // draft is restored instead of being silently consumed as a phantom turn.
    if (turnConflictFailure) throw turnConflictFailure;
    if (browserSendFailure) {
      setBrowserWebSendRecoveries((current) => {
        const next = { ...current };
        if (browserCanonicalOutcome === 'uncertain') {
          next[browserRecoveryKey] = {
            key: browserRecoveryKey,
            message: bubbleText,
            priorUserCount: browserWebPriorUserCount,
          };
        } else {
          delete next[browserRecoveryKey];
        }
        return next;
      });
      if (browserCanonicalOutcome !== 'accepted') throw browserSendFailure;
    }
    } finally {
      if (streamControlRef.current?.sendToken === sendLease.token) streamControlRef.current = null;
      if (messageSendGateRef.current!.release(sendLease)) {
        sendPreparingRef.current = false;
        setSendPreparing(false);
        sendingRef.current = false;
        pendingSteerSubmissionsRef.current.clear();
        appendedSteerRowsRef.current.clear();
        appliedSteerIdsRef.current.clear();
        if (sendTargetStillActive()) {
          setResponding(false);
          setStreamingReply(false);
          setSteeringState('idle');
          setPendingApproval(null);
          setVoiceApproval(null);
          if (isLocalCli) setReviewRefreshToken((tick) => tick + 1);
        }
      }
    }
  }, [ui, clearUsageLimitRuntimeWait, createLocalTurnRenderer, noteBrowserMemorySent, prepareBrowserContextForSend, restoreUsageLimitWait, returnUndeliveredDraft, setChatForOwner, updateBrowserContextFromSnapshot]);

  const reconcileBrowserWebRecovery = useCallback(async (recovery: BrowserWebSendRecovery) => {
    const owner = activeViewOwnerRef.current;
    if (browserWebRecoveryBusyKeysRef.current.has(recovery.key) || owner.key !== recovery.key) return;
    const nav = sessionNavRef.current;
    const currentSource = chatRef.current.source;
    if (!nav || (currentSource !== 'gemini' && currentSource !== 'grok-web')) return;

    browserWebRecoveryBusyKeysRef.current.add(recovery.key);
    setBrowserWebRecoveryBusyKeys((current) => ({ ...current, [recovery.key]: true }));
    try {
      const response = await apiClient.fetch(codexSessionPageUrl(nav.fetchUrl) || nav.fetchUrl);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error || !Array.isArray(data.messages)) {
        throw new Error(data.error || 'Could not reload the canonical conversation.');
      }
      if (!sameConversationViewOwner(activeViewOwnerRef.current, owner)) return;

      const incoming = data.messages as ChatMessage[];
      const canonicalUsers = incoming.filter((message) => message.role === 'user');
      const matchingNewTurn = canonicalUsers
        .slice(recovery.priorUserCount)
        .some((message) => message.text.trim() === recovery.message.trim());
      const outcome: 'accepted' | 'uncertain' = matchingNewTurn ? 'accepted' : 'uncertain';

      setChatForOwner(owner, (current) => ({
        ...current,
        title: data.title || current.title,
        messages: incoming,
        warnings: Array.isArray(data.warnings) ? data.warnings : current.warnings,
        error: outcome === 'uncertain'
          ? 'The conversation changed, but Cortex still cannot confirm whether the previous message was accepted. Reconcile again before resending.'
          : null,
        errorCode: outcome === 'uncertain' ? current.errorCode : undefined,
        actionUrl: outcome === 'uncertain' ? current.actionUrl : undefined,
      }));

      if (outcome === 'accepted') {
        setBrowserWebSendRecoveries((current) => {
          const next = { ...current };
          delete next[recovery.key];
          return next;
        });
        setBrowserComposerTextCommands((current) => ({
          ...current,
          [recovery.key]: {
            token: ++browserComposerCommandSequenceRef.current,
            text: '',
          },
        }));
      }
    } catch (value) {
      if (!sameConversationViewOwner(activeViewOwnerRef.current, owner)) return;
      setChatForOwner(owner, (current) => ({
        ...current,
        error: value instanceof Error ? value.message : 'Could not reconcile the previous message.',
      }));
    } finally {
      browserWebRecoveryBusyKeysRef.current.delete(recovery.key);
      setBrowserWebRecoveryBusyKeys((current) => {
        const next = { ...current };
        delete next[recovery.key];
        return next;
      });
    }
  }, [setChatForOwner]);

  const resolveBrowserWebRecovery = useCallback((
    recovery: BrowserWebSendRecovery,
    resolution: 'restore' | 'accepted',
  ) => {
    const owner = activeViewOwnerRef.current;
    if (owner.key !== recovery.key) return;
    setBrowserWebSendRecoveries((current) => {
      const next = { ...current };
      delete next[recovery.key];
      return next;
    });
    setBrowserComposerTextCommands((current) => ({
      ...current,
      [recovery.key]: {
        token: ++browserComposerCommandSequenceRef.current,
        text: resolution === 'restore' ? recovery.message : '',
      },
    }));
    setChatForOwner(owner, (current) => ({
      ...current,
      messages: resolution === 'restore'
        ? removeUnconfirmedBrowserOptimism(current.messages, recovery)
        : current.messages,
      error: null,
      errorCode: undefined,
      actionUrl: undefined,
    }));
  }, [setChatForOwner]);

  const consumeBrowserComposerTextCommand = useCallback((token: number) => {
    setBrowserComposerTextCommands((current) => {
      const entry = Object.entries(current).find(([, command]) => command.token === token);
      if (!entry) return current;
      const next = { ...current };
      delete next[entry[0]];
      return next;
    });
  }, []);

  const sendDraftMessage = useCallback(async (text: string, files?: File[], options?: VoiceTurnOptions) => {
    if (agentConfigSavePendingRef.current[providerRef.current]) {
      throw new Error('Wait for the model setting to finish saving, then send your message.');
    }
    const send = draftSendRef.current;
    if (!send) return;
    await send(text, files, options);
  }, []);

  // Starts a fresh session optimistically. Mirrors sendMessage: the chat view
  // opens immediately with the user's first message and a thinking bubble, while
  // the (slow) create call — which doesn't return a session id until the first
  // turn finishes — runs in the background. When it lands we swap in the real
  // transcript. This makes starting a session feel like sending a message in an
  // existing chat instead of blocking on a "Starting…" button.
  const startSession = useCallback<StartSession>(
    (text, descriptor) => {
      detachSendFromView();
      const pendingKey = `pending:${Date.now()}`;
      openChatAbortRef.current?.abort();
      openChatRequestRef.current += 1;
      const pendingOwner = replaceConversationView(pendingKey, {
        title: descriptor.title,
        meta: '',
        source: descriptor.source,
        messages: [{ role: 'user', text, timestamp: new Date().toISOString() }],
        loading: false,
        error: null,
      });
      if (!pendingOwner) return;
      setDraftSendEnabled(false);
      draftSendRef.current = null;
      setReloadConfig(null);
      replaceSessionNav(null);
      setReviewFocus(null);
      setChatReviewSummary(null);
      setResponding(true);

      descriptor
        .create({ setResponding })
        .then(({ key, base }) => {
          // The user may have opened a different session while this was creating;
          // only take over the view if we're still showing this pending session.
          if (!sameConversationViewOwner(activeViewOwnerRef.current, pendingOwner)) return;
          setResponding(false);
          markComposerAdoption(key);
          openChat(key, base, { sourceOwner: pendingOwner });
        })
        .catch((e) => {
          if (!sameConversationViewOwner(activeViewOwnerRef.current, pendingOwner)) return;
          const claudeLoginRequired = isClaudeCliLoginRequired(e);
          const codexLoginRequired = isCodexCliLoginRequired(e);
          const apiKeyAttention = isProviderApiKeyInvalid(e) && (provider === 'claude' || provider === 'codex') ? provider : null;
          const antigravityLoginRequired = isAntigravityCliLoginRequired(e);
          const antigravityInstallMissing = isAntigravityCliNotInstalled(e);
          const grokLoginRequired = isGrokCliLoginRequired(e);
          const grokInstallMissing = isGrokCliNotInstalled(e);
          const kimiLoginRequired = isKimiCliLoginRequired(e);
          const kimiInstallMissing = isKimiCliNotInstalled(e);
          const kimiPurchaseRequired = isKimiCliPurchaseRequired(e);
          setClaudeCliLoginRequired(claudeLoginRequired);
          setCodexCliLoginRequired(codexLoginRequired);
          setProviderApiKeyAttention(apiKeyAttention);
          setAntigravityCliLoginRequired(antigravityLoginRequired);
          setGrokCliLoginRequired(grokLoginRequired);
          setKimiCliLoginRequired(kimiLoginRequired || kimiPurchaseRequired);
          if (antigravityInstallMissing) {
            setAntigravityCliStatus({
              loggedIn: false,
              installed: false,
              error: e instanceof Error ? e.message : 'Antigravity CLI (agy) is not installed.',
            });
          }
          if (grokInstallMissing) {
            setGrokCliStatus({ loggedIn: false, installed: false, error: e instanceof Error ? e.message : 'Grok Build CLI is not installed.' });
          }
          if (kimiInstallMissing) {
            setKimiCliStatus({ loggedIn: false, installed: false, error: e instanceof Error ? e.message : 'Kimi Code CLI is not installed.' });
          }
          if (kimiPurchaseRequired) {
            setKimiCliStatus({ loggedIn: false, installed: true, purchaseRequired: true, error: e instanceof Error ? e.message : 'Kimi Code requires an active paid plan.' });
          }
          setResponding(false);
          setChatForOwner(pendingOwner, (c) => ({
            ...c,
            error: claudeLoginRequired || codexLoginRequired || antigravityLoginRequired || antigravityInstallMissing || grokLoginRequired || grokInstallMissing || kimiLoginRequired || kimiInstallMissing || kimiPurchaseRequired
              ? null
              : e instanceof Error ? e.message : 'Could not create session',
          }));
        });
    },
    [detachSendFromView, markComposerAdoption, openChat, replaceConversationView, replaceSessionNav, setChatForOwner],
  );

  // Open a Knowledge Graph conversation reference directly in the chat view.
  // Doc ids are `conversation:<provider>:<slug>/<sessionId>` for a whole
  // conversation and `conversation-turn:<provider>:<slug>/<sessionId>#<turn>`
  // for a single turn (see lib/knowledge-graph/indexer.ts) — both resolve to
  // the same session. Slugs are dash-encoded paths (no ':' or '/'), so the
  // provider is one token, the sessionId the last path segment (minus any
  // '#turn' suffix). We rebuild the same key/base the session list uses.
  const openConversationFromRef = useCallback((ref: EntityReference) => {
    const m = ref.docId.match(/^conversation(?:-turn)?:([^:]+):(.+)\/([^/#]+)(?:#\d+)?$/);
    if (!m) return;
    const [, providerKind, slug, sessionId] = m;
    if (!slug || !sessionId) return;

    const p: Provider = ENGINE_KINDS.includes(providerKind as Provider)
      ? (providerKind as Provider)
      : 'claude';
    const source = cliSourceForProvider(p);
    const qs = `?provider=${p}`;
    const key = `${p}:${source}:${slug}:${sessionId}`;
    const url = `/api/session/${slug}/${sessionId}${qs}`;

    setGlobalSearchOpen(false);
    setProvider(p);
    setTab('local');
    openChat(key, {
      title: ref.title,
      meta: p === 'claude' ? sessionId : `${providerLabel(p)} · ${sessionId}`,
      source,
      url,
      sendUrl: url,
    });
  }, [openChat]);

  const activeAgentOptions = agentModelOptionsByProvider[provider];
  const activeAgentModel = normalizeAgentModel(provider, agentModelByProvider[provider], activeAgentOptions);
  const activeAgentReasoning = normalizeReasoning(provider, activeAgentModel, agentReasoningByProvider[provider], activeAgentOptions);
  const activeAgentFastMode = agentFastModeByProvider[provider];
  const activeAgentConfigSave = agentConfigSaveByProvider[provider];
  const activeAgentConfigSaving = activeAgentConfigSave?.status === 'saving';
  const activeSessionProvider = isAgentCliSource(chat.source) ? cliProviderForKey(activeKey) : undefined;
  const activeCliProvider = activeSessionProvider && supportsMcpTools(activeSessionProvider)
    ? activeSessionProvider
    : undefined;
  const builderSessionActive = installedProducts[CORTEX_BUILDER_PRODUCT_ID] === true
    && chat.source === 'local'
    && isCortexBuilderWorkspacePath(chat.cwd);
  const pointerContextOn = isAgentCliSource(chat.source) && pointerContextEnabled(pointerContextSetting.mode);
  usePublishPointerContextActive(pointerContextOn);
  const activeLocalIds = sessionNav?.sendUrl ? localSessionIdsFromSendUrl(sessionNav.sendUrl) : null;
  // Display only: transcript refreshes keep writing the provider's title to chat.title.
  const activeForkInfo = sidebarForkInfo?.provider === activeSessionProvider ? sidebarForkInfo?.info ?? EMPTY_FORK_INFO : EMPTY_FORK_INFO;
  const displayedChatTitle = (activeLocalIds && activeForkInfo.get(activeLocalIds.sessionId)?.title) || chat.title;
  // A new session's sendUrl appears only after its first turn; the provider
  // identifies it much earlier through `session_identified`.
  const identifiedDraftRow = pendingSessionRows.rows.find((row) => row.draftKey === activeKey && row.slug && row.sessionId);
  const identifiedDraftIds = identifiedDraftRow ? { slug: identifiedDraftRow.slug!, sessionId: identifiedDraftRow.sessionId! } : null;
  const installedAppSource = installedAppSourceForSession(
    chat.source,
    activeSessionProvider,
    activeLocalIds,
    identifiedDraftIds,
  );
  // The mini app the session builds, if any: shared by its project bar and its
  // header line. A Builder session with a Cortex development app has its own bar.
  const builderDevBar = builderSessionActive && !!builderStatus?.targets.find((target) => target.id === builderStatus.activeTargetId)?.hasDev;
  const projectOrigin = useMiniAppOrigin(installedProducts[CORTEX_BUILDER_PRODUCT_ID] === true, chat.cwd);
  const miniAppSession = useMiniAppSession(builderDevBar ? null : installedAppSource, chat.cwd, chat.messages, builderDevBar ? null : projectOrigin);
  // Release on a mini app opens Builder on it, as the sidebar's Builder badge does.
  const builderInstalled = installedProducts[CORTEX_BUILDER_PRODUCT_ID] === true;
  const miniAppCwd = chat.cwd;
  const openMiniAppPathInBuilder = useCallback((path: string | undefined) => {
    setBuilderTargetRequest(path ? { kind: 'miniapp', slug: projectSlugForCwd(path), path, nonce: Date.now() } : null);
    void openBuilderWithPass();
  }, [openBuilderWithPass]);
  useMiniAppAgentWorkspace({
    builderInstalled, builderOpen, openInBuilder: openMiniAppPathInBuilder,
    closeBuilder: () => setBuilderOpen(false), sessionId: installedAppSource?.sessionId,
  });
  // A chat that wrote a mini app in any folder makes that folder a Builder target
  // (and gives it the sidebar badge), as a Builder-generated project is.
  const miniAppHtmlPath = miniAppSession?.path;
  // The folder of the app this session builds: its own one when the app was made from the conversation.
  const miniAppFolder = miniAppCwd && miniAppHtmlPath?.startsWith(miniAppCwd) ? sessionAppFolder(miniAppCwd, miniAppHtmlPath) : miniAppCwd;
  const openMiniAppInBuilder = useCallback(() => openMiniAppPathInBuilder(miniAppFolder), [miniAppFolder, openMiniAppPathInBuilder]);
  useEffect(() => {
    if (!builderInstalled || !miniAppCwd || !miniAppHtmlPath || !miniAppHtmlPath.startsWith(miniAppCwd)) return;
    void adoptMiniAppProject(sessionAppFolder(miniAppCwd, miniAppHtmlPath), installedAppSource ? { provider: installedAppSource.provider, slug: installedAppSource.slug, sessionId: installedAppSource.sessionId, path: miniAppHtmlPath } : undefined);
  }, [builderInstalled, miniAppCwd, miniAppHtmlPath, installedAppSource?.sessionId]);
  const renameActiveTitle = useActiveSessionRename({
    provider: activeSessionProvider,
    activeKey,
    ids: activeLocalIds,
    projects: localProjects ?? [],
    displayedTitle: displayedChatTitle,
    onNameChanged: handleSessionNameChanged,
    onCatalogRefreshNeeded: retryProjects,
  });
  const activeTitlePending = sessionTitlePending(pendingSessionRows.rows, activeKey, activeLocalIds?.sessionId ?? null);
  const activeGeneratedTitle = pendingGeneratedTitle(pendingSessionRows.rows, activeKey, activeLocalIds?.sessionId ?? null);
  const sessionWorking = !!(
    !responding
    && activeSessionProvider
    && activeLocalIds
    && workingSessionKeys.has(sessionActivityKey(activeSessionProvider, activeLocalIds.sessionId))
  );
  const viewedSessionIds = (sessionNav?.sendUrl || sessionNav?.fetchUrl ? localSessionIdsFromSendUrl(sessionNav.sendUrl || sessionNav.fetchUrl) : null) ?? identifiedDraftIds;
  const unseenFinishedSessionKeys = useUnseenFinishedSessions(
    observedSessionKeys,
    tab === 'local' && activeSessionProvider && viewedSessionIds ? sessionActivityKey(activeSessionProvider, viewedSessionIds.sessionId) : null,
  );
  // A first turn has a provider-owned session identity before it has sendUrl.
  // Bind the existing shared runtime observer then, so pending approvals do
  // not depend on completing or reselecting that first turn.
  const approvalSessionUrl = sessionNav?.sendUrl ?? (installedAppSource
    ? `/api/session/${encodeURIComponent(installedAppSource.slug)}/${encodeURIComponent(installedAppSource.sessionId)}?provider=${installedAppSource.provider}`
    : null);
  useSessionApprovalSync(realtimeVoiceApprovalIdRef.current ? null : approvalSessionUrl, activeSessionProvider, pendingApproval, setPendingApproval);
  const pendingMerge = usePendingMerge(activeSessionProvider ?? null, activeLocalIds?.sessionId ?? null, responding);
  useSessionSideChatWorkspace({
    session: tab === 'local' && activeLocalIds && activeSessionProvider
      ? { provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId }
      : null,
    model: activeAgentModel,
    effort: activeAgentReasoning,
    browserOpen,
    simulatorOpen,
    setSimulatorOpen,
  });
  // Reconciles the open transcript once a re-attached turn ends. Providers
  // without transcript polling would otherwise keep a stale, blocked view.
  const refreshReattachedTranscript = useCallback(async (key: string) => {
    const nav = sessionNavRef.current;
    const owner = activeViewOwnerRef.current;
    if (!nav || owner.key !== key || sendingRef.current || workerSessionPageUrl(nav.fetchUrl)) return;
    const url = codexSessionPageUrl(nav.fetchUrl) || nav.fetchUrl;
    try {
      const response = await apiClient.fetch(url, { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (data?.error || !sameConversationViewOwner(activeViewOwnerRef.current, owner) || sendingRef.current) return;
      conversationEtagRef.current = response.headers.get('etag');
      setChatForOwner(owner, (current) => mergeConversationRefresh(current, data, current.page?.baseUrl || url));
    } catch {
      // The regular transcript poll or the next open reconciles instead.
    }
  }, [setChatForOwner]);
  useRunningTurnReattach({
    activeKey,
    sessionUrl: sessionNav?.sendUrl ?? null,
    provider: activeSessionProvider,
    navigationEpoch: openChatRequestRef.current,
    enabled: isAgentCliSource(chat.source) && !!activeLocalIds,
    activeKeyRef,
    streamControlRef,
    setResponding,
    setStreamingReply,
    setSteeringState,
    setReattachedTurnView,
    onTurnFinished: refreshReattachedTranscript,
  });
  const hasSessionVoiceSettings = !!(
    activeSessionProvider
    && activeLocalIds
    && isAgentCliSource(chat.source)
    && chat.cwd
  );
  // Behind CORTEX_CHAT_HUD (plans/cortex-chat-hud): the Electron menu
  // item/accelerator only knows a shortcut was pressed, not which session is
  // focused — it asks the renderer, which is the one thing that actually
  // knows. `chatHudFocusRef` always holds the latest identity so the
  // subscription below (registered once) never opens the HUD against a
  // stale session.
  const chatHudFocusRef = useRef<{ provider: Provider; slug: string; sessionId: string } | null>(null);
  chatHudFocusRef.current = activeSessionProvider && activeLocalIds && isAgentCliSource(chat.source)
    ? { provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId }
    : null;
  useEffect(() => window.claudeSessions?.chatHud?.onRequestOpen?.(() => {
    const identity = chatHudFocusRef.current;
    if (identity) {
      void window.claudeSessions?.chatHud?.open?.(identity);
      return;
    }
    // No persisted session is focused: open a provider-only HUD draft. The
    // first send uses /api/session/new and retargets this same HUD window to
    // the canonical slug/sessionId returned by the terminal event.
    void window.claudeSessions?.chatHud?.open?.({ provider: providerRef.current, draft: true });
  }), []);
  // Closing the HUD must reconcile the main window from the provider
  // transcript, not show whatever was cached before the HUD's turn ran
  // (plans/cortex-chat-hud/README.md "Success criteria": "Closing the HUD
  // reopens the main window on the HUD's final session and reconciles from
  // broker plus provider transcript without duplicate rows"). Confirmed via
  // real testing that without this, the main window silently kept showing a
  // stale transcript missing the HUD's own turn until the user manually
  // reselected the session. `openChat` already treats a restore as a cold
  // open that drops any seeded transcript and refetches
  // (see its `lastOpenChatByProviderRef` usage above), so re-invoking it with
  // the session's own remembered base is the correct, existing reconciliation
  // path — this is not a new fetch mechanism.
  const openChatRef = useRef(openChat);
  openChatRef.current = openChat;
  useOpenHudConversation(openConversationFromRef, async (backend) => {
    // Computer control is app-wide, so the new chat opens with it on.
    await apiClient.fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ computerControl: true }) });
    computerPreferenceRef.current = true;
    // Saved before the call starts, which reads the app-wide choice.
    await apiClient.fetch('/api/computer-backend/preference', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backend }) });
    openAgentDraft('codex');
    return () => {
      const draftId = voiceDraftIdRef.current;
      if (draftId) changeComputerBackend(backend, { provider: 'codex', url: `/api/session/draft/${encodeURIComponent(draftId)}?provider=codex` });
    };
  }, () => {
    const focused = chatHudFocusRef.current;
    return focused && (focused.provider === 'codex' || focused.provider === 'claude')
      ? { provider: focused.provider, slug: focused.slug, sessionId: focused.sessionId, title: displayedChatTitle }
      : null;
  });
  useEffect(() => window.claudeSessions?.chatHud?.onChanged?.((status) => {
    if (status.open) return;
    const target = status.target as { provider: Provider; slug: string; sessionId: string } | null;
    const current = chatHudFocusRef.current;
    if (!target || !current) return;
    if (target.provider !== current.provider || target.slug !== current.slug || target.sessionId !== current.sessionId) return;
    const remembered = lastOpenChatByProviderRef.current[target.provider];
    if (remembered && activeKeyRef.current === remembered.key) {
      void openChatRef.current(remembered.key, { ...remembered.base, reload: false });
    }
  }), []);
  useEffect(() => {
    if (!builderSessionActive) {
      setBuilderStatus(null);
      return undefined;
    }

    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await apiClient.fetch('/api/builder/status', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Could not load Builder status');
        const nextStatus = await response.json() as BuilderStatus;
        if (!controller.signal.aborted) setBuilderStatus(nextStatus);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // Leave the last known state visible. The badge is a shortcut, never a
        // source of truth; opening it always performs Builder's own refresh.
      }
    };

    void refresh();
    const interval = window.setInterval(
      () => { void refresh(); },
      builderStatus?.job?.state === 'running' ? 1_500 : 5_000,
    );
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [builderSessionActive, builderStatus?.job?.state]);
  useEffect(() => {
    const request = builderStatus?.overlayOpenRequest;
    if (!request || request.expiresAt <= Date.now() || consumedBuilderOverlayRequestRef.current === request.id) return;
    consumedBuilderOverlayRequestRef.current = request.id;
    if (request.externalUrl) void openExternalUrl(request.externalUrl);
    if (request.openOverlay) void openBuilderWithPass();
  }, [builderStatus?.overlayOpenRequest, openBuilderWithPass]);
  const selectedVoicePersona = hasSessionVoiceSettings ? voicePersona : defaultVoicePersona;
  const selfFixChatError = useCallback(async (signal: AbortSignal): Promise<string> => {
    if (!chat.error || chat.sessionLoadError !== true || !chat.retryUrl || !activeKey || !activeSessionProvider || !isAgentCliSource(chat.source)) {
      throw new Error('This error has no exact local session recovery target.');
    }
    await recoverSessionOpen(activeSessionProvider, chat.retryUrl, signal);
    signal.throwIfAborted();
    await openChat(activeKey, { title: chat.title, meta: chat.meta, source: chat.source, url: chat.retryUrl,
      sendUrl: sessionNav?.sendUrl || chat.retryUrl, cwd: chat.cwd });
    return 'Session catalog refreshed and exact session readback succeeded.';
  }, [activeKey, activeSessionProvider, chat.cwd, chat.error, chat.meta, chat.retryUrl, chat.sessionLoadError, chat.source, chat.title, openChat, sessionNav?.sendUrl]);
  const chatErrorContext: Partial<FixableErrorContext> | null = chat.error ? {
    message: chat.error,
    code: chat.errorCode,
    operation: chat.sessionLoadError ? 'Load conversation' : 'Chat/session operation',
    source: chat.source,
    cwd: chat.cwd,
    provider: activeSessionProvider || provider,
    url: sessionNav?.fetchUrl,
    slug: activeLocalIds?.slug,
    sessionId: activeLocalIds?.sessionId,
    recentMessages: (chat.messages || []).slice(-8).map((msg) => ({
      role: msg.role,
      text: msg.text,
      timestamp: msg.timestamp,
    })),
  } : null;
  const reaMcpIncident = chat.errorCode === 'app_mcp_failed'
    && chat.diagnosticIncident?.target.feature === 'app-install'
    && chat.diagnosticIncident.target.appId === REA_APP_ID
    ? chat.diagnosticIncident : null;
  const localLlmReady = provider !== 'local'
    || (localLlmStatus?.reachable === true && activeAgentOptions.length > 0 && !!activeAgentModel);
  const localLlmSendBlocked = provider === 'local' && chat.source === 'local' && !localLlmReady;
  const metaModelApiSendBlocked = provider === 'meta'
    && tab === 'local'
    && chat.source === 'local'
    && (
      metaModelApiStatusPhase !== 'ready'
      || metaModelApiStatus?.enabled !== true
      || !metaModelApiStatus.configured
      || (metaModelApiStatus.source === 'config' && !metaModelApiStatus.lastValidatedAt)
    );
  const museSubscriptionControls = provider === 'meta' && metaModelApiStatus?.mode === 'subscription';
  const metaSetupError = activeSessionProvider === 'meta'
    && !!chat.errorCode
    && ['meta_disabled', 'meta_key_required', 'meta_key_invalid', 'meta_no_models', 'meta_model_unavailable'].includes(chat.errorCode);
  // Backs the composer's editable working-directory field for a fresh draft
  // (see draftCwdEditable below). A ref, not state, because the async send
  // handler closed over in openAgentDraft needs the latest value without
  // being recreated on every keystroke.
  const getLastActiveCwd = useLastActiveWorkingDirectory(
    !draftSendEnabled && isAgentCliSource(chat.source) ? chat.cwd : undefined,
  );
  const draftCwdRef = useRef('');
  const draftSidebarFolderRef = useRef<string | undefined>(undefined);
  const [draftCwdEditable, setDraftCwdEditable] = useState(false);
  const setDraftCwd = useCallback((value: string) => {
    draftCwdRef.current = value;
    setChat(current => ({ ...current, cwd: value || undefined, meta: value }));
  }, [setChat]);

  const openAgentDraft = useCallback((
    targetProvider: Provider,
    cwd?: string,
    options?: { sidebarFolderId?: string; initialCwd?: string; title?: string; initialComposerText?: string; initialComposerFiles?: File[]; draftImportSummary?: ImportedConversationDraftSummary; fork?: PreparedForkDraft; sessionOrigin?: 'continue'; onCreated?: () => void },
  ) => {
    const source = cliSourceForProvider(targetProvider);
    draftSidebarFolderRef.current = options?.sidebarFolderId;
    const cwdForced = cwd !== undefined;
    const initialCwd = cwdForced ? cwd : (options?.initialCwd ?? getLastActiveCwd());
    draftCwdRef.current = initialCwd || '';
    setDraftCwdEditable(!cwdForced);
    permissionModeRef.current = globalPermissionMode;
    setPermissionMode(globalPermissionMode);
    ponytailModeRef.current = DEFAULT_PONYTAIL_MODE;
    setPonytailMode(DEFAULT_PONYTAIL_MODE);
    draftResponseStyleOverrideRef.current = 'inherit';
    setDraftResponseStyleOverride('inherit');
    setVoiceNarration('normal');
    setVoiceMode(DEFAULT_VOICE_MODE_PREFERENCE);
    setVoiceName(null);
    setVoiceFilter(DEFAULT_VOICE_FILTER_PRESET);
    openDraftChat(
      // A fork opens onto its own history, so it does not share the new-chat draft slot.
      `draft:${targetProvider}:${source}:${options?.fork ? 'fork-' : ''}${Date.now()}`,
      {
        title: options?.title || (targetProvider === 'meta' ? ui('newMetaChat') : ui('newValueCLISession', { value: providerLabel(targetProvider) })),
        meta: initialCwd || '',
        cwd: initialCwd || undefined,
        source,
        forkLineage: options?.fork ? {
          forkId: options.fork.forkId,
          source: options.fork.source,
          inheritedMessages: options.fork.inheritedMessages,
          inheritedMessageCount: options.fork.inheritedMessageCount,
          earlierCursor: options.fork.earlierCursor,
          omissions: options.fork.omissions,
        } : undefined,
        initialComposerText: options?.initialComposerText,
        initialComposerFiles: options?.initialComposerFiles,
        draftImportSummary: options?.draftImportSummary,
      },
      async (text, files, browserMemory, browserWorkspaceOwner, onApproval, computerControl, obsidian, rea, voiceOptions, onStream, cortexBuilder, capforge, signal) => {
        const effectiveCwd = cwdForced ? cwd : (draftCwdRef.current.trim() || undefined);
        // Always pin the session route to its actual engine. Omitting this for
        // Claude made the API fall back to the saved default provider, so a
        // Claude session opened from a Codex-default app returned "Not found".
        const qs = `?provider=${targetProvider}`;
        const title = options?.title || promptDisplayTitle(text);
        const chatFor = (slug: string, sessionId: string, canonicalCwd: string | undefined) => ({
          key: `${targetProvider}:${source}:${slug}:${sessionId}`,
          base: {
            title,
            meta: targetProvider === 'claude' ? sessionId : `${providerLabel(targetProvider)} · ${sessionId}`,
            cwd: canonicalCwd,
            source,
            forkLineage: options?.fork ? {
              forkId: options.fork.forkId,
              source: options.fork.source,
              inheritedMessages: options.fork.inheritedMessages,
              inheritedMessageCount: options.fork.inheritedMessageCount,
              earlierCursor: options.fork.earlierCursor,
              omissions: options.fork.omissions,
            } : undefined,
            url: `/api/session/${slug}/${sessionId}${qs}`,
            sendUrl: `/api/session/${slug}/${sessionId}${qs}`,
          },
        });
        const voiceTurn = isVoiceTurnOptions(voiceOptions);
        // Read the picker at send time: a model chosen after opening the draft must apply to its first turn.
        // Voice turns send it too; the server's voice model policy decides whether to keep it.
        const turnAgentConfig = agentTurnPayload(
          targetProvider,
          agentModelByProviderRef.current,
          agentReasoningByProviderRef.current,
          agentModelOptionsByProviderRef.current,
        );
        const createdStream = await createSessionStreamed(
          {
            message: text,
            surface: 'cortex-window',
            provider: targetProvider,
            cwd: effectiveCwd,
            sessionOrigin: options?.sessionOrigin,
            browserMemory,
            browserWorkspaceOwner,
            permissionMode: permissionModeRef.current,
            ponytailMode: ponytailModeRef.current,
            responseStyleOverride: draftResponseStyleOverrideRef.current,
            computerControl,
            computerBackend: computerBackendRef.current,
            obsidian,
            rea,
            capforge,
            cortexBuilder,
            chromeDevToolsTarget,
            ...(options?.fork ? {
              forkCapability: options.fork.capability,
              forkRequestId: options.fork.forkRequestId,
            } : {}),
            // A voice call that speaks its own replies sends an ordinary message.
            ...(voiceTurn && !voiceOptions.onReply ? {
              voice: true,
              voiceSpoken: voiceOptions.voiceSpoken !== false,
              voiceLanguage: voiceOptions.language,
              voiceNarration: normalizeVoiceNarrationVerbosity(voiceOptions.narration),
              ...(voiceOptions.interruptedHeardPrefix ? { voiceInterruptedHeardPrefix: voiceOptions.interruptedHeardPrefix } : {}),
            } : {}),
            ...turnAgentConfig,
          },
          files,
          onApproval,
          onStream,
          signal,
          ui('approvalRequested'),
        ).catch((error) => {
          // The provider persisted a real session before this first turn failed
          // or was stopped. Hand the caller that session so it is adopted
          // rather than stranded behind a draft the sidebar never shows.
          const stranded = error?.strandedSession as { slug: string; sessionId: string } | undefined;
          if (stranded && options?.sidebarFolderId) {
            try { placeNewSidebarSession(targetProvider, options.sidebarFolderId, stranded.slug, stranded.sessionId, effectiveCwd); } catch { /* Keep the durable session usable if preferences cannot save. */ }
          }
          if (stranded && !options?.fork) error.strandedChat = chatFor(stranded.slug, stranded.sessionId, effectiveCwd);
          throw error;
        });
        const adopted = createdStream.adoption;
        if (adopted && adopted.provider !== targetProvider) {
          throw new Error('The fork child was adopted by the wrong provider.');
        }
        const slug = adopted?.slug || createdStream.slug;
        const sessionId = adopted?.sessionId || createdStream.sessionId;
        const canonicalCwd = adopted?.cwd || effectiveCwd;
        if (options?.sidebarFolderId) {
          try { placeNewSidebarSession(targetProvider, options.sidebarFolderId, slug, sessionId, canonicalCwd); } catch { /* The provider session remains usable if display preferences cannot save. */ }
        }
        if (options?.fork && adopted) saveForkTargetLink(options.fork, adopted);
        options?.onCreated?.();
        return chatFor(slug, sessionId, canonicalCwd);
      },
    );
  }, [ui, chromeDevToolsTarget, getLastActiveCwd, globalPermissionMode, openDraftChat]);

  const openPreparedForkDraft = useCallback((draft: PreparedForkDraft) => {
    const prompt = draft.handoffPrompt || 'Continue from where the previous agent left off.';
    openAgentDraft(draft.provider, draft.cwd, {
      title: forkTitle(draft.sourceTitle),
      fork: draft,
      ...(draft.handoffPrompt !== undefined ? { initialComposerText: prompt } : {}),
    });
    const draftOwner = activeViewOwnerRef.current;
    if (draft.handoffAutoStart) void sendDraftMessage(prompt).catch((error) => {
      setChatForOwner(draftOwner, (current) => ({ ...current, error: error instanceof Error ? error.message : 'Could not start the handoff.' }));
    });
  }, [openAgentDraft, sendDraftMessage, setChatForOwner]);

  const acceptPreparedForkDraft = useCallback((draft: PreparedForkDraft) => {
    savePreparedForkDraft(draft);
    setForkSessionSource(null);
    setTab('local');
    setProjectsRefreshNonce((value) => value + 1);
    if (provider === draft.provider) {
      openPreparedForkDraft(draft);
      return;
    }
    pendingPreparedForkRef.current = draft;
    skipAutomaticDraftProviderRef.current = draft.provider;
    setProvider(draft.provider);
  }, [openPreparedForkDraft, provider]);

  // Rewind is previewed until the next send: later turns are hidden and the
  // message is back in the composer, but nothing changes on the server, so
  // Cancel rewind restores the view. Sending cuts the provider transcript,
  // reloads the chat, then sends once that reload settles (see effect below).
  const [rewindPreview, setRewindPreview] = useState<{
    key: string;
    target: SessionRewindTarget;
    session: { provider: Provider; slug: string; sessionId: string };
  } | null>(null);
  const pendingRewindSendRef = useRef<{ key: string; text: string; files?: File[]; options?: VoiceTurnOptions } | null>(null);
  // A single-message rewind's draft and the session it will replace once sent.
  const [restartDraft, setRestartDraft] = useState<{ draftKey: string; original: { key: string; base: OpenChatBase } } | null>(null);
  const replaceRestartedSession = useCallback(async (
    original: { key: string; base: OpenChatBase },
    session: { provider: Provider; slug: string; sessionId: string },
  ) => {
    setRestartDraft(null);
    try {
      const response = await apiClient.fetch(`/api/session/${encodeURIComponent(session.slug)}/${encodeURIComponent(session.sessionId)}?provider=${session.provider}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      handleSessionDeleted(original.key, session.slug, session.sessionId);
    } catch (error) {
      // The new session already exists; the old one simply stays listed.
      console.warn('[rewind] could not delete the restarted session', error);
    }
  }, [handleSessionDeleted]);
  const cancelRestartDraft = useCallback(() => {
    if (!restartDraft) return;
    setRestartDraft(null);
    void openChat(restartDraft.original.key, restartDraft.original.base);
  }, [openChat, restartDraft]);
  const rewindSessionInPlace = useCallback(async (session: { provider: Provider; slug: string; sessionId: string }, target: SessionRewindTarget) => {
    const key = activeKeyRef.current;
    const cwd = chatRef.current.cwd;
    if (target.kind === 'rewind') {
      if (!key) return;
      setRewindPreview({ key, target, session });
      setBrowserComposerTextCommands((current) => ({
        ...current,
        [key]: { token: ++browserComposerCommandSequenceRef.current, text: target.prompt },
      }));
      return;
    }
    const { mode } = await requestSessionRewind(session, target.selection);
    const last = lastOpenChatByProviderRef.current[session.provider];
    if (mode === 'restart') {
      // The session's only message was selected: start over in a draft in the
      // same folder with that message prefilled. The old session is deleted
      // only once the draft's first turn is persisted, so Cancel draft (or
      // leaving the draft) keeps it.
      if (!key || activeKeyRef.current !== key || last?.key !== key) return;
      openAgentDraft(session.provider, cwd, {
        initialComposerText: target.prompt,
        onCreated: () => void replaceRestartedSession(last, session),
      });
      const draftKey = activeKeyRef.current;
      if (draftKey) setRestartDraft({ draftKey, original: last });
      return;
    }
  }, [openAgentDraft, replaceRestartedSession]);

  const cancelRewindPreview = useCallback(() => {
    const key = rewindPreview?.key;
    setRewindPreview(null);
    if (key) setBrowserComposerTextCommands((current) => ({
      ...current,
      [key]: { token: ++browserComposerCommandSequenceRef.current, text: '' },
    }));
  }, [rewindPreview]);

  useEffect(() => {
    if (rewindPreview && rewindPreview.key !== activeKey) setRewindPreview(null);
  }, [activeKey, rewindPreview]);

  const sendMessageWithRewind = useCallback(async (text: string, files?: File[], options?: VoiceTurnOptions) => {
    const preview = rewindPreview;
    if (!preview || preview.key !== activeKeyRef.current) return sendMessage(text, files, options);
    const last = lastOpenChatByProviderRef.current[preview.session.provider];
    await requestSessionRewind(preview.session, preview.target.selection);
    setRewindPreview(null);
    if (!last || last.key !== preview.key || activeKeyRef.current !== preview.key) return;
    pendingRewindSendRef.current = { key: preview.key, text, files, options };
    // A worker-paged chat (Codex, Meta) would reopen from its cached preview,
    // which still holds the removed turns and never enters the loading state
    // the send waits for.
    forgetSessionOpenPreview(last.base.url);
    await openChat(last.key, last.base);
  }, [openChat, rewindPreview, sendMessage]);
  // A new conversation in a project folder (Builder, the session apps toolbar), so
  // it uses the provider picked in the sidebar like every other new session.
  const openProjectChat = (path: string, title?: string, firstMessage?: string) => {
    openAgentDraft(provider, path, { title });
    // openAgentDraft installs the draft send callback synchronously, so a
    // generate prompt becomes an ordinary first turn.
    if (firstMessage) void sendDraftMessage(firstMessage);
  };
  // What the composer sends with, or undefined while this chat cannot take a turn.
  const composerSend = claudeCliSendBlocked || codexCliSendBlocked || antigravityCliSendBlocked || grokCliSendBlocked || kimiCliSendBlocked || localLlmSendBlocked ? undefined : sessionNav ? sendMessageWithRewind : draftSendEnabled ? sendDraftMessage : undefined;

  const retryAfterTurnLimit = async (compactFirst: boolean) => {
    const limit = chat.turnLimit;
    if (!limit || !composerSend) return;
    const key = activeKey;
    const owner = activeViewOwner;
    if (compactFirst && !(await runContextCompaction())) return;
    if (activeKeyRef.current !== key) return;
    try {
      // A turn that already answered or ran tools is continued, not repeated.
      await (limit.answered ? composerSend(t_turnLimit('continuePrompt')) : composerSend(limit.text, limit.files));
    } catch {
      setChatForOwner(owner, (current) => ({ ...current, turnLimit: limit }));
    }
  };

  useEffect(() => {
    const pending = pendingRewindSendRef.current;
    if (!pending || chat.loading) return;
    pendingRewindSendRef.current = null;
    if (activeKey !== pending.key) return;
    const owner = activeViewOwner;
    void sendMessage(pending.text, pending.files, pending.options).catch((error) => {
      setChatForOwner(owner, (current) => ({ ...current, error: error instanceof Error ? error.message : 'Could not send the message.' }));
    });
  }, [activeKey, activeViewOwner, chat.loading, sendMessage, setChatForOwner]);

  useEffect(() => {
    const pending = pendingPreparedForkRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingPreparedForkRef.current = null;
    openPreparedForkDraft(pending);
  }, [openPreparedForkDraft, provider]);

  const openForkParent = useCallback(() => {
    const lineage = chatRef.current.forkLineage;
    if (!lineage) return;
    const parent = forkParentChat(lineage);
    setTab('local');
    if (provider === parent.provider) {
      openChat(parent.key, parent.base);
      return;
    }
    pendingForkParentRef.current = parent;
    skipAutomaticDraftProviderRef.current = parent.provider;
    setProvider(parent.provider);
  }, [openChat, provider]);

  const discardForkDraft = useCallback(() => {
    const lineage = chatRef.current.forkLineage;
    if (lineage) removePreparedForkDraft(lineage.forkId);
    openForkParent();
  }, [openForkParent]);

  useEffect(() => {
    const pending = pendingForkParentRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingForkParentRef.current = null;
    openChat(pending.key, pending.base);
  }, [openChat, provider]);

  const [projectDirectoryChoice, setProjectDirectoryChoice] = useState<{
    readonly project: Project;
    readonly candidates: readonly string[];
  } | null>(null);
  const openProjectDraftAt = useCallback((project: Project, cwd: string) => {
    setProjectDirectoryChoice(null);
    openAgentDraft(provider, cwd, { title: ui('newSessionInValue', { value: project.label }) });
  }, [openAgentDraft, provider, ui]);
  const openProjectDraft = useCallback(async (project: Project) => {
    try {
      const folder = (project as SidebarProject).sidebarFolder;
      if (folder) { openAgentDraft(provider, undefined, { initialCwd: folder.cwd, sidebarFolderId: folder.id }); return; }
      const response = await apiClient.fetch(`/api/projects/${encodeURIComponent(project.slug)}?provider=${provider}`);
      const payload = await response.json().catch(() => ({}));
      const candidates = projectDirectoryConflictCandidates(payload);
      if (candidates.length) {
        setProjectDirectoryChoice({ project, candidates });
        return;
      }
      if (!response.ok || typeof payload.cwd !== 'string' || !payload.cwd) {
        throw new Error(payload.error || 'Could not resolve this project directory.');
      }
      openProjectDraftAt(project, payload.cwd);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : ui('couldNotStartASessionInThisProject'));
    }
  }, [ui, openAgentDraft, openProjectDraftAt, provider]);

  const startSessionHere = useCallback(() => {
    setTab('local');
    openAgentDraft(provider, undefined, {
      initialCwd: draftSendEnabled ? draftCwdRef.current : (chat.cwd || getLastActiveCwd()),
      sidebarFolderId: draftSendEnabled ? draftSidebarFolderRef.current
        : activeLocalIds ? sidebarFolderForSession(provider, activeLocalIds.slug, activeLocalIds.sessionId) : undefined,
    });
  }, [chat.cwd, getLastActiveCwd, openAgentDraft, provider, draftSendEnabled, activeLocalIds]);

  // View > Dive with no composer to call from opens a session here first.
  useEffect(() => window.claudeSessions?.view?.onToggle?.((key) => { if ((key as string) === 'dive') requestDive(startSessionHere); }), [startSessionHere]);

  // WhatsApp auto-reply refuses a signed-out provider and sends the user here:
  // a new draft for that provider shows its sign-in (or Local setup) card. The
  // draft opens once the provider switch has rendered, because switching
  // provider resets the open chat.
  const [pendingSignInDraft, setPendingSignInDraft] = useState<Provider | null>(null);
  useEffect(() => {
    const onOpenSignIn = (event: Event) => {
      const target = (event as CustomEvent<{ provider?: string }>).detail?.provider;
      if (target !== 'claude' && target !== 'codex' && target !== 'local') return;
      setProvider(target);
      setTab('local');
      setPendingSignInDraft(target);
    };
    window.addEventListener(OPEN_PROVIDER_SIGN_IN_EVENT, onOpenSignIn);
    return () => window.removeEventListener(OPEN_PROVIDER_SIGN_IN_EVENT, onOpenSignIn);
  }, []);
  useEffect(() => {
    if (!pendingSignInDraft || provider !== pendingSignInDraft) return;
    setPendingSignInDraft(null);
    openAgentDraft(pendingSignInDraft);
  }, [openAgentDraft, pendingSignInDraft, provider]);

  const newFolderBusyRef = useRef(false);
  const startNewFolder = useCallback(async () => {
    if (newFolderBusyRef.current) return;
    newFolderBusyRef.current = true;
    try {
      const pick = window.claudeSessions?.pickDirectory;
      if (!pick) throw new Error(t_workspace('newFolderDesktopOnly'));
      const cwd = await pick('create');
      if (!cwd) return;
      const sidebarFolderId = registerSidebarFolder(provider, cwd);
      setTab('local');
      openAgentDraft(provider, undefined, { initialCwd: cwd, sidebarFolderId });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : t_workspace('newFolderFailed'));
    } finally { newFolderBusyRef.current = false; }
  }, [openAgentDraft, provider, t_workspace]);

  useWorkspaceKeyboardShortcuts({
    onToggleSearch: toggleGlobalSearch,
    onToggleSideChat: toggleSessionSideChatIfAvailable,
    onNewSession: startSessionHere,
    onNewFolder: startNewFolder,
    onOpenSettings: openSettings,
  });

  const startNativeAutomationSetup = useCallback(() => {
    if (!providerSupports(activeSessionProvider, 'conversationalAutomation')) return;
    const setupPrompt = conversationalAutomationSetupPrompt(activeSessionProvider);
    if (!setupPrompt) return;
    const currentCwd = draftCwdRef.current.trim() || undefined;
    openAgentDraft(activeSessionProvider, currentCwd, { title: ui('setUpScheduledTask') });
    // openAgentDraft installs the draft send callback synchronously. Submitting
    // this bootstrap through it creates a completely ordinary provider session
    // and renders the setup interview as a normal conversation.
    void sendDraftMessage(setupPrompt);
  }, [ui, activeSessionProvider, openAgentDraft, sendDraftMessage]);

  // Same bootstrap as startNativeAutomationSetup: an ordinary provider session
  // whose first message asks for mcp-creator. Native tooling providers use the
  // installed skill; Antigravity's runner resolves the bundled skill directly.
  const startMcpCreatorSession = useCallback(() => {
    if (!activeSessionProvider || !supportsMcpManager(activeSessionProvider)) return;
    setMcpModalOpen(false);
    openAgentDraft(activeSessionProvider, draftCwdRef.current.trim() || undefined, { title: ui('createMCPServer') });
    void sendDraftMessage('Use the mcp-creator skill to help me create a new MCP server. Ask me what it should do first.');
  }, [ui, activeSessionProvider, openAgentDraft, sendDraftMessage]);

  const activeWebConversation = useMemo(() => {
    if (!activeKey) return null;
    const match = activeKey.match(/^(chatgpt|claude):([A-Za-z0-9_-]+)$/);
    if (!match) return null;
    return {
      source: match[1] as 'chatgpt' | 'claude',
      conversationId: match[2],
    };
  }, [activeKey]);

  const pendingImportedContinuationRef = useRef<{
    targetProvider: ContinuationProvider;
    imported: ConversationProjectImportResult;
  } | null>(null);
  const skipAutomaticDraftProviderRef = useRef<Provider | null>(null);
  useSidebarAgent();
  useSidebarDragAutoScroll();
  useMcpSessionDraft(provider, providerRef, setProvider, setTab, skipAutomaticDraftProviderRef, openAgentDraft);
  const preparedForkRecoveryStartedRef = useRef(false);

  useEffect(() => {
    if (preparedForkRecoveryStartedRef.current) return;
    preparedForkRecoveryStartedRef.current = true;
    void restoreLatestPreparedForkDraft().then((recovery) => {
      if (!recovery || recovery.state === 'reconciliation_required') return;
      setTab('local');
      if (recovery.state === 'ready_draft') {
        if (providerRef.current === recovery.draft.provider) openPreparedForkDraft(recovery.draft);
        else {
          pendingPreparedForkRef.current = recovery.draft;
          skipAutomaticDraftProviderRef.current = recovery.draft.provider;
          setProvider(recovery.draft.provider);
        }
        return;
      }
      const target = recovery.target;
      const source = cliSourceForProvider(target.provider);
      const key = `${target.provider}:${source}:${target.slug}:${target.sessionId}`;
      const url = `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}?provider=${target.provider}`;
      const base: OpenChatBase = {
        title: forkTitle(recovery.draft.sourceTitle),
        meta: target.provider === 'claude' ? target.sessionId : `${providerLabel(target.provider)} · ${target.sessionId}`,
        cwd: target.cwd,
        source,
        forkLineage: {
          forkId: recovery.draft.forkId,
          source: recovery.draft.source,
          inheritedMessages: recovery.draft.inheritedMessages,
          inheritedMessageCount: recovery.draft.inheritedMessageCount,
          earlierCursor: recovery.draft.earlierCursor,
          omissions: recovery.draft.omissions,
        },
        url,
        sendUrl: url,
      };
      if (providerRef.current === target.provider) openChat(key, base);
      else {
        pendingChatRestoreRef.current = { key, base };
        skipAutomaticDraftProviderRef.current = target.provider;
        setProvider(target.provider);
      }
    });
  }, [openChat, openPreparedForkDraft]);

  const openImportedContinuationDraft = useCallback((
    targetProvider: ContinuationProvider,
    imported: ConversationProjectImportResult,
  ) => {
    openAgentDraft(targetProvider, imported.projectPath, {
      title: ui('continueValue', { value: imported.archive.title }),
      sessionOrigin: 'continue',
      initialComposerText: imported.bootstrapPrompt,
      draftImportSummary: conversationImportDraftSummary(imported),
    });
  }, [ui, openAgentDraft]);

  const openContinuationDraft = useCallback((continuation: PreparedContinuation) => {
    const prompt = continuation.handoffPrompt === undefined ? CONTINUE_CONVERSATION_PROMPT
      : `${CONTINUE_CONVERSATION_PROMPT}${continuation.handoffPrompt ? `\n\n${continuation.handoffPrompt}` : ''}`;
    openAgentDraft(continuation.provider, continuation.cwd, {
      title: ui('continueValue', { value: continuation.sourceTitle }),
      sessionOrigin: 'continue',
      initialComposerText: prompt,
      initialComposerFiles: [continuation.transcript],
    });
    const draftOwner = activeViewOwnerRef.current;
    if (continuation.handoffAutoStart) void sendDraftMessage(prompt, [continuation.transcript]).catch((error) => {
      setChatForOwner(draftOwner, (current) => ({ ...current, error: error instanceof Error ? error.message : 'Could not start the handoff.' }));
    });
  }, [ui, openAgentDraft, sendDraftMessage, setChatForOwner]);

  const acceptContinuation = useCallback((continuation: PreparedContinuation) => {
    setContinueSessionSource(null);
    setTab('local');
    if (provider === continuation.provider) {
      openContinuationDraft(continuation);
      return;
    }
    // Same deferral as imported continuations: the provider-reset effect would
    // otherwise wipe this draft's prompt and attachment.
    pendingContinuationRef.current = continuation;
    skipAutomaticDraftProviderRef.current = continuation.provider;
    setProvider(continuation.provider);
  }, [openContinuationDraft, provider]);

  useEffect(() => {
    const pending = pendingContinuationRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingContinuationRef.current = null;
    openContinuationDraft(pending);
  }, [openContinuationDraft, provider]);

  useEffect(() => {
    if (!pendingHandoff || responding || !sessionNav?.sendUrl) return;
    const owner = activeViewOwner;
    const ids = localSessionIdsFromSendUrl(sessionNav.sendUrl);
    const { source, event } = pendingHandoff;
    if (!ids || decodeURIComponent(ids.slug) !== source.slug || decodeURIComponent(ids.sessionId) !== source.sessionId
      || provider !== source.provider) return;
    setPendingHandoff(null);
    void (async () => {
      try {
        const prepared = await prepareSessionHandoff(source, event);
        if (sessionNavRef.current?.sendUrl !== sessionNav.sendUrl
          || !sameConversationViewOwner(activeViewOwnerRef.current, owner)) return;
        if (prepared.mode === 'fork') acceptPreparedForkDraft(prepared.draft);
        else acceptContinuation(prepared.draft);
      } catch (error) {
        if (sessionNavRef.current?.sendUrl === sessionNav.sendUrl
          && sameConversationViewOwner(activeViewOwnerRef.current, owner)) {
          setChatForOwner(owner, (current) => ({ ...current, error: error instanceof Error ? error.message : 'Could not prepare the handoff.' }));
        }
      }
    })();
  }, [acceptContinuation, acceptPreparedForkDraft, activeViewOwner, pendingHandoff, provider, responding, sessionNav, setChatForOwner]);

  agentRenameDepsRef.current = { providerRef, onNameChanged: handleSessionNameChanged, retryProjects };

  const continueImportedConversation = useCallback((
    targetProvider: ContinuationProvider,
    imported: ConversationProjectImportResult,
  ) => {
    setTab('local');
    setProjectsRefreshNonce((value) => value + 1);
    if (provider === targetProvider) {
      openImportedContinuationDraft(targetProvider, imported);
      return;
    }

    // Changing provider clears the active chat in the provider-reset effect.
    // Defer this imported draft until that reset has run so it cannot erase the
    // selected project directory or the continuation bootstrap prompt.
    pendingImportedContinuationRef.current = { targetProvider, imported };
    if (isSubscriptionCliProvider(targetProvider)) {
      skipAutomaticDraftProviderRef.current = targetProvider;
    }
    setProvider(targetProvider);
  }, [openImportedContinuationDraft, provider]);

  useEffect(() => {
    const pending = pendingImportedContinuationRef.current;
    if (!pending || pending.targetProvider !== provider) return;
    pendingImportedContinuationRef.current = null;
    openImportedContinuationDraft(pending.targetProvider, pending.imported);
  }, [openImportedContinuationDraft, provider]);

  const previousDraftProviderRef = useRef(provider);
  useEffect(() => {
    const switchedToSubscriptionCli = previousDraftProviderRef.current !== provider && isSubscriptionCliProvider(provider);
    previousDraftProviderRef.current = provider;
    if (skipAutomaticDraftProviderRef.current === provider) {
      skipAutomaticDraftProviderRef.current = null;
      return;
    }
    if (!isSubscriptionCliProvider(provider) || responding) return;
    if (activeKey?.startsWith(`draft:${provider}:`) || activeKey?.startsWith(`${provider}:`)) return;
    if (!switchedToSubscriptionCli && activeKey) return;
    openAgentDraft(provider);
  }, [activeKey, openAgentDraft, provider, responding]);

  // Second half of the per-tab conversation memory: the [provider] effect above
  // wiped the chat view and queued the restore, and the draft effect has been
  // skipped, so reopening here leaves the tab exactly where the user left it.
  useEffect(() => {
    const pending = pendingChatRestoreRef.current;
    if (!pending) return;
    pendingChatRestoreRef.current = null;
    openChat(pending.key, pending.base);
  }, [openChat, provider]);

  // Same reopening for a tab left on a new chat: its text is in the composer
  // draft store, so a fresh draft under the same slot brings it back.
  useEffect(() => {
    const pending = pendingDraftResumeRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingDraftResumeRef.current = null;
    openAgentDraft(provider, undefined, { initialCwd: pending.cwd, sidebarFolderId: pending.sidebarFolderId });
  }, [openAgentDraft, provider]);

  const providerAuthCardBlocking = isProviderAuthCardBlocking({
    providerApiKeyAttention,
    metaModelApiSendBlocked,
    claudeCliSendBlocked,
    checkingClaudeCliLogin,
    codexCliSendBlocked,
    checkingCodexCliLogin,
    antigravityCliMissing,
    antigravityCliNeedsLogin,
    checkingAntigravityCliLogin,
    grokCliMissing,
    grokCliNeedsLogin,
    checkingGrokCliLogin,
    kimiCliMissing,
    kimiCliNeedsLogin,
    checkingKimiCliLogin,
    localLlmSendBlocked,
  });
  // Sweet Wallet onboarding may need a provider other than the selected one
  // (Jarvis needs Codex; text uses any signed-in CLI). Like the Council
  // handoff, switch first and open the titled draft only after the
  // provider-change reset above has run, so the reset cannot erase it.
  const pendingSweetDraftRef = useRef<{ provider: Provider; title: string } | null>(null);
  const openSweetOnboardingDraft = useCallback((title: string, target?: string) => {
    if (target !== 'claude' && target !== 'codex') {
      openAgentDraft(provider, undefined, { title });
      return;
    }
    pendingSweetDraftRef.current = { provider: target, title };
    skipAutomaticDraftProviderRef.current = target;
    setProvider(target);
  }, [openAgentDraft, provider]);
  useEffect(() => {
    const pending = pendingSweetDraftRef.current;
    if (!pending || pending.provider !== provider) return;
    pendingSweetDraftRef.current = null;
    openAgentDraft(pending.provider, undefined, { title: pending.title });
  }, [openAgentDraft, provider]);
  useDesktopAnalytics();
  const sweetOnboarding = useSweetOnboarding({
    ready: taskNotificationPermissionOnboarding === null,
    activeProvider: provider,
    draftCanSend: draftSendEnabled && isAgentCliSource(chat.source) && !providerAuthCardBlocking,
    activeChatKey: activeKey,
    canSendToActiveChat: !!sessionNav && !providerAuthCardBlocking,
    openDraft: openSweetOnboardingDraft,
    sendDraft: (text) => { void sendDraftMessage(text).catch(() => { }); },
    sendToActiveChat: (text) => { void sendMessage(text).catch(() => { }); },
  });

  // One-shot handoff from the Council page ("Continue in chat"). Two phases: read
  // the payload and switch provider on mount, then open the seeded draft only
  // once the provider-change reset (the [provider] effect above) has run — this
  // effect is declared later, so it fires after that reset on the same commit and
  // its draft survives.
  const pendingCouncilHandoffRef = useRef<{ provider: Provider; text?: string } | null>(null);
  const councilHandoffReadRef = useRef(false);
  useEffect(() => {
    if (councilHandoffReadRef.current) return;
    councilHandoffReadRef.current = true;
    let raw: string | null = null;
    try { raw = window.sessionStorage.getItem('cortex.council.continue'); } catch { return; }
    if (!raw) return;
    try { window.sessionStorage.removeItem('cortex.council.continue'); } catch { /* best effort */ }
    let handoff: { provider?: unknown; model?: unknown; text?: unknown };
    try { handoff = JSON.parse(raw); } catch { return; }
    const valid: Provider[] = [...ENGINE_KINDS];
    const p = valid.includes(handoff.provider as Provider) ? handoff.provider as Provider : null;
    if (!p) return;
    if (typeof handoff.model === 'string' && handoff.model) {
      setAgentModelByProvider((cur) => ({ ...cur, [p]: handoff.model as string }));
    }
    pendingCouncilHandoffRef.current = { provider: p, text: typeof handoff.text === 'string' ? handoff.text : undefined };
    skipAutomaticDraftProviderRef.current = p;
    setProvider(p);
    setTab('local');
  }, []);

  useEffect(() => {
    const pending = pendingCouncilHandoffRef.current;
    if (!pending || provider !== pending.provider) return;
    pendingCouncilHandoffRef.current = null;
    openAgentDraft(pending.provider, undefined, { initialComposerText: pending.text });
  }, [provider, openAgentDraft]);

  // "Ask about this bot", from the OpenBot dashboard window.
  //
  // The dashboard deliberately has no chat of its own: Cortex owns sessions,
  // transcripts and memory, and a second chat in that window would be a second
  // place conversations live — the exact thing dropping CopilotKit Intelligence
  // avoided. So the window sends a bot id and this opens an ordinary draft.
  //
  // The session is rooted at the bot's own session folder
  // (~/.cortex-ai-sessions/openbot/sessions/<botId>) rather than Cortex's
  // generic default directory — the same trick Cortex Builder uses to make its
  // own sessions recognisable. Two things follow from that:
  //
  //  1. correctness no longer depends on the composer's prefilled text. That
  //     text only ever covered the first message, and only if the user did not
  //     delete it before sending — which is exactly what happened the first
  //     time this shipped: asked to open a page, the model reached for
  //     Cortex's own browser tools instead of the bot's. The cwd now carries a
  //     system-prompt reminder that applies to every turn regardless of what
  //     the user types (app/api/session/new/route.ts,
  //     lib/openbot-workspace.ts), so the composer text below can go back to
  //     being what it should have been from the start: something a person
  //     would actually type, not an instruction to the model wearing a human's
  //     voice.
  //  2. the folder shows up in the sidebar with a badge back to this bot (see
  //     isOpenbotWorkspaceProject below).
  //
  // The cwd arrives already computed, from the main process's openbot:ask
  // payload, rather than through a POST to a route that ensures it exists.
  // That prep call used to sit between the click and the draft appearing —
  // no session or policy state is decided by it, it is pure path arithmetic,
  // so making the click wait on an HTTP round trip (through a Next process
  // that may still be compiling the route) bought nothing. The directory
  // itself is created lazily, the same way the app-managed default directory
  // always has been: /api/session/new ensures it on the first real message,
  // which has to run anyway.
  const openOpenbotSession = useCallback((botId: string, cwd: string) => {
    // Focusing the workspace (electron/openbot-main.js) is not enough if a
    // modal is sitting on top of it — the App Store is exactly how somebody
    // gets to a bot's "Ask about this bot" button in the first place, so it is
    // the one most likely to still be open over the new session it caused.
    setAppStoreOpen(false);
    setMcpModalOpen(false);
    setBuilderOpen(false);
    setGlobalSearchOpen(false);
    setScheduledTasksOpen(false);
    setMetaModelApiSetupOpen(false);
    setLocalLlmSettingsOpen(false);
    setTab('local');
    openAgentDraft(provider, cwd, {
      title: `OpenBot · ${botId}`,
      initialComposerText: 'What can you help me do with this bot?',
    });
  }, [provider, openAgentDraft]);

  useEffect(() => {
    const subscribe = window.claudeSessions?.openbot?.onAsk;
    if (!subscribe) return;
    return subscribe(({ botId, cwd }) => openOpenbotSession(botId, cwd));
  }, [openOpenbotSession]);

  // The sidebar badge's own way to open the OpenBot window. Deliberately not
  // the App Store card's `openOpenbot` (defined inside AppStorePanel, a
  // sibling component this one cannot reach) or its subscription pre-check:
  // the real enforcement is server-side, in electron/openbot-main.js's own
  // `requireAppStoreSubscription` call, so a badge that skips the client-side
  // upsell still cannot open the window without an active subscription — it
  // would just surface as this catch instead of a nicer in-app prompt.
  const openOpenbotFromBadge = useCallback(async () => {
    try {
      const openNativeWindow = window.claudeSessions?.openbot?.open;
      if (!openNativeWindow) throw new Error('The OpenBot dashboard requires the Cortex desktop app.');
      const status = await openNativeWindow();
      if (!status.open) throw new Error('Could not open the OpenBot window.');
    } catch (e) {
      window.alert(e instanceof Error ? e.message : ui('couldNotOpenOpenBot'));
    }
  }, [ui]);

  const updateConversationImport = useCallback((
    source: UiConversationSource,
    conversationId: string,
    updater: (current: ConversationImportOperation) => ConversationImportOperation | null,
  ) => {
    const key = conversationImportKey(source, conversationId);
    setConversationImports((current) => {
      const existing = current[key] || createConversationImportOperation(source, conversationId, activeKeyRef.current);
      const next = updater(existing);
      if (!next) {
        if (!(key in current)) return current;
        const rest = { ...current };
        delete rest[key];
        return rest;
      }
      return { ...current, [key]: next };
    });
  }, []);

  const setConversationImportOpen = useCallback((
    source: UiConversationSource,
    conversationId: string,
    open: boolean,
  ) => {
    updateConversationImport(source, conversationId, (current) => ({
      ...current,
      open,
      minimized: open ? false : current.status !== 'idle',
    }));
  }, [updateConversationImport]);

  const setConversationImportProvider = useCallback((
    source: UiConversationSource,
    conversationId: string,
    targetProvider: ContinuationProvider,
  ) => {
    updateConversationImport(source, conversationId, (current) => ({
      ...current,
      targetProvider,
    }));
  }, [updateConversationImport]);

  const chooseConversationImportTargetDirectory = useCallback(async (
    source: UiConversationSource,
    conversationId: string,
  ) => {
    const selected = await window.claudeSessions?.pickDirectory?.();
    if (!selected) return;
    updateConversationImport(source, conversationId, (current) => ({
      ...current,
      targetDirectory: selected,
    }));
  }, [updateConversationImport]);

  const dismissConversationImport = useCallback((
    source: UiConversationSource,
    conversationId: string,
  ) => {
    updateConversationImport(source, conversationId, () => null);
  }, [updateConversationImport]);

  const openImportedConversationResult = useCallback((operation: ConversationImportOperation) => {
    if (!operation.result) return;
    setSideChatOpen(false);
    dismissConversationImport(operation.source, operation.conversationId);
    continueImportedConversation(operation.targetProvider, operation.result);
  }, [continueImportedConversation, dismissConversationImport]);

  const setSideChatImportConversation = useCallback((
    source: UiConversationSource,
    conversationId: string | null,
  ) => {
    setSideChatImportConversationIds((current) => (
      current[source] === conversationId ? current : { ...current, [source]: conversationId }
    ));
  }, []);

  const runConversationImport = useCallback(async (
    source: UiConversationSource,
    conversationId: string,
  ) => {
    const key = conversationImportKey(source, conversationId);
    const current = conversationImportsRef.current[key] || createConversationImportOperation(source, conversationId, activeKeyRef.current);
    if (current.status === 'running') return;

    const startedFromActiveConversation = activeKeyRef.current === key;
    const targetProvider = current.targetProvider;
    const targetDirectory = current.targetDirectory;
    updateConversationImport(source, conversationId, (existing) => ({
      ...existing,
      targetProvider,
      targetDirectory,
      status: 'running',
      stage: 'fetching',
      messages: 0,
      completedAssets: 0,
      totalAssets: 0,
      downloadedAssets: 0,
      failedAssets: 0,
      downloadedBytes: 0,
      open: true,
      minimized: false,
      startedFromActiveConversation,
      error: undefined,
      result: undefined,
    }));

    let terminalResult: ConversationProjectImportResult | null = null;
    let terminalError: string | null = null;

    try {
      const res = await apiClient.fetch('/api/conversation-projects/import', {
        method: 'POST',
        headers: {
          'Accept': 'application/x-ndjson',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source,
          conversationId,
          ...(targetDirectory ? { targetDirectory } : {}),
        }),
      });
      await readNdjson(res, (msg: ConversationProjectImportEvent) => {
        if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
        if (msg.type === 'progress') {
          if (msg.stage === 'fetching') {
            updateConversationImport(source, conversationId, (existing) => ({ ...existing, stage: 'fetching' }));
            return;
          }
          if (msg.stage === 'preparing') {
            if (typeof msg.messages !== 'number' || typeof msg.totalAssets !== 'number') {
              throw new Error('Import stream returned an invalid preparing event.');
            }
            updateConversationImport(source, conversationId, (existing) => ({
              ...existing,
              stage: 'preparing',
              messages: msg.messages,
              totalAssets: msg.totalAssets,
            }));
            return;
          }
          if (msg.stage === 'downloading') {
            if (
              typeof msg.completedAssets !== 'number'
              || typeof msg.totalAssets !== 'number'
              || typeof msg.downloadedAssets !== 'number'
              || typeof msg.failedAssets !== 'number'
              || typeof msg.downloadedBytes !== 'number'
            ) {
              throw new Error('Import stream returned an invalid file-progress event.');
            }
            updateConversationImport(source, conversationId, (existing) => ({
              ...existing,
              stage: 'downloading',
              completedAssets: msg.completedAssets,
              totalAssets: msg.totalAssets,
              downloadedAssets: msg.downloadedAssets,
              failedAssets: msg.failedAssets,
              downloadedBytes: msg.downloadedBytes,
            }));
            return;
          }
          if (msg.stage === 'writing' || msg.stage === 'verifying' || msg.stage === 'finalizing') {
            updateConversationImport(source, conversationId, (existing) => ({
              ...existing,
              stage: msg.stage,
            }));
            return;
          }
          throw new Error('Import stream returned an unknown progress stage.');
        }
        if (msg.type === 'done') {
          if (!msg.result || typeof msg.result !== 'object') {
            throw new Error('Import stream returned an invalid completion event.');
          }
          terminalResult = msg.result;
          return;
        }
        if (msg.type === 'error') {
          if (typeof msg.error !== 'string' || !msg.error.trim()) {
            throw new Error('Import stream returned an invalid error event.');
          }
          terminalError = msg.error;
        }
      });

      if (terminalError) {
        updateConversationImport(source, conversationId, (existing) => ({
          ...existing,
          status: 'error',
          stage: null,
          open: true,
          minimized: false,
          error: terminalError || 'Could not import the conversation',
        }));
        return;
      }

      if (!terminalResult) {
        updateConversationImport(source, conversationId, (existing) => ({
          ...existing,
          status: 'unconfirmed',
          stage: null,
          open: true,
          minimized: false,
          error: 'Cortex could not confirm whether the import completed. Check the destination folder before retrying.',
        }));
        return;
      }

      const result = terminalResult as ConversationProjectImportResult;
      const status = conversationImportResultStatus(result);
      const latest = conversationImportsRef.current[key] || current;
      const shouldAutoOpen = latest.startedFromActiveConversation && activeKeyRef.current === key && !latest.minimized;
      if (shouldAutoOpen) {
        dismissConversationImport(source, conversationId);
        continueImportedConversation(targetProvider, result);
        return;
      }
      updateConversationImport(source, conversationId, (existing) => ({
        ...existing,
        status,
        stage: null,
        messages: result.report.totals.messages,
        completedAssets: result.report.totals.assets,
        totalAssets: result.report.totals.assets,
        downloadedAssets: result.report.totals.downloadedAssets,
        failedAssets: result.report.totals.failedAssets,
        downloadedBytes: result.report.totals.downloadedBytes,
        open: true,
        minimized: false,
        error: undefined,
        result,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not import the conversation';
      updateConversationImport(source, conversationId, (existing) => ({
        ...existing,
        status: 'error',
        stage: null,
        open: true,
        minimized: false,
        error: message,
      }));
    }
  }, [continueImportedConversation, dismissConversationImport, updateConversationImport]);

  const activeConversationImport = activeWebConversation
    ? conversationImports[conversationImportKey(activeWebConversation.source, activeWebConversation.conversationId)] || null
    : null;
  const inlineSideChatImportKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const source of Object.keys(sideChatImportConversationIds) as UiConversationSource[]) {
      const conversationId = sideChatImportConversationIds[source];
      if (conversationId) keys.add(conversationImportKey(source, conversationId));
    }
    return keys;
  }, [sideChatImportConversationIds]);
  const floatingConversationImports = useMemo(() => Object.values(conversationImports).filter((operation) => {
    if (operation.status === 'idle') return false;
    if (activeConversationImport?.key === operation.key && operation.open && !operation.minimized) return false;
    if (inlineSideChatImportKeys.has(operation.key) && operation.open && !operation.minimized) return false;
    return true;
  }), [activeConversationImport?.key, conversationImports, inlineSideChatImportKeys]);
  useSessionGoalRead({
    enabled: sessionAuxiliaryReady, key: activeKey,
    sessionId: activeLocalIds?.sessionId ?? null, provider: activeSessionProvider ?? null,
    onRead: (key, data) => setGoalByKey(current => ({ ...current, [key]: normalizeGoalUiState((data as { goal?: unknown } | null)?.goal) })),
  });
  const contextUrl = sessionNav && sessionAuxiliaryReady && isAgentCliSource(chat.source)
    ? sessionContextUrl(sessionNav.fetchUrl)
    : null;
  useEffect(() => {
    if (!contextUrl || !activeKey || !activeSessionProvider) {
      setContextControl(null);
      return;
    }
    const controller = new AbortController();
    const key = activeKey;
    apiClient.fetch(contextUrl, { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.json().then((data) => ({ response, data })).catch(() => ({ response, data: {} })))
      .then(({ response, data }) => {
        if (controller.signal.aborted || activeKeyRef.current !== key || !response.ok || !data?.context) return;
        const status = data.context as Partial<ContextStatus>;
        setContextControl({
          key,
          usedTokens: Number.isFinite(status.usedTokens) ? Math.max(0, Number(status.usedTokens)) : estimateContextTokens(chat.messages),
          limitTokens: Number.isFinite(status.limitTokens) ? Math.max(0, Number(status.limitTokens)) : 0,
          source: status.source === 'provider' ? 'provider' : 'transcript-estimate',
          canCompact: status.canCompact === true,
          automaticCompaction: status.automaticCompaction === true,
          unsupportedReason: typeof status.unsupportedReason === 'string' ? status.unsupportedReason : undefined,
          compacting: false,
          compactError: null,
        });
      })
      .catch(() => {
        // The transcript estimate remains useful if the optional status endpoint
        // is unavailable during a dev-server restart.
      });
    return () => controller.abort();
  }, [activeKey, activeSessionProvider, chat.page?.estimatedContextTokens, contextUrl]);

  const runContextCompaction = useCallback(async () => {
    if (!contextUrl || !sessionNav || !activeKey || !activeSessionProvider || responding) return false;
    const key = activeKey;
    const owner = activeViewOwner;
    setContextControl((current) => current?.key === key ? { ...current, compacting: true, compactError: null } : current);
    try {
      const response = await apiClient.fetch(contextUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeSessionProvider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}),
        },
        body: JSON.stringify({ provider: activeSessionProvider }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.error) throw new Error(data?.error || 'Context compression failed.');
      const status = data?.context as Partial<ContextStatus> | undefined;
      if (sameConversationViewOwner(activeViewOwnerRef.current, owner) && status) {
        setContextControl((current) => current?.key === key ? {
          ...current,
          usedTokens: Number.isFinite(status.usedTokens) ? Math.max(0, Number(status.usedTokens)) : current.usedTokens,
          limitTokens: Number.isFinite(status.limitTokens) && Number(status.limitTokens) > 0 ? Number(status.limitTokens) : current.limitTokens,
          source: status.source === 'provider' ? 'provider' : current.source,
          canCompact: status.canCompact === true,
          compacting: false,
          compactError: null,
        } : current);
      }
      const transcriptResponse = await apiClient.fetch(codexSessionPageUrl(sessionNav.fetchUrl) || sessionNav.fetchUrl, { cache: 'no-store' });
      const transcript = await transcriptResponse.json().catch(() => ({}));
      if (sameConversationViewOwner(activeViewOwnerRef.current, owner) && !transcript?.error) {
        setChatForOwner(owner, (current) => mergeConversationRefresh(current, transcript, sessionNav.fetchUrl));
      }
      return true;
    } catch (error: any) {
      if (sameConversationViewOwner(activeViewOwnerRef.current, owner)) {
        setContextControl((current) => current?.key === key ? {
          ...current,
          compacting: false,
          compactError: error?.message || 'Context compression failed.',
        } : current);
      }
      return false;
    }
  }, [activeKey, activeSessionProvider, activeViewOwner, contextUrl, responding, sessionNav, setChatForOwner]);

  const activeContextLimit = getAgentContextWindow(provider, activeAgentModel, activeAgentOptions);
  const liveContext = contextControl?.key === activeKey ? contextControl : null;
  const contextUsage = useMemo(() => (
    isAgentCliSource(chat.source)
      ? {
        used: liveContext?.usedTokens ?? chat.page?.estimatedContextTokens ?? estimateContextTokens(chat.messages),
        limit: liveContext?.limitTokens || activeContextLimit,
        source: liveContext?.source || 'transcript-estimate',
        canCompact: liveContext?.canCompact === true && !responding,
        compacting: liveContext?.compacting === true,
        compactError: liveContext?.compactError,
        onCompact: runContextCompaction,
      }
      : undefined
  ), [activeContextLimit, activeKey, chat.messages, chat.page?.estimatedContextTokens, chat.source, liveContext, responding, runContextCompaction]);
  const activeReviewCandidateUrl = useMemo(() => (
    chat.source === 'local' && sessionAuxiliaryReady
      ? gitReviewUrlFromSessionUrl(sessionNav?.fetchUrl || sessionNav?.sendUrl) : null
  ), [chat.source, sessionAuxiliaryReady, sessionNav]);
  useEffect(() => {
    if (!activeReviewCandidateUrl || gitReviewAvailabilityRef.current[activeReviewCandidateUrl] === true) return;
    const controller = new AbortController();
    const url = gitReviewAvailabilityUrl(activeReviewCandidateUrl);
    apiClient.fetch(url, { signal: controller.signal })
      .then((res) => res.json().then((body) => ({ res, body })).catch(() => ({ res, body: {} })))
      .then(({ res, body }) => {
        const available = res.ok && body?.available === true;
        gitReviewAvailabilityRef.current = {
          ...gitReviewAvailabilityRef.current,
          [activeReviewCandidateUrl]: available,
        };
        setGitReviewAvailabilityByUrl(gitReviewAvailabilityRef.current);
        if (!available) {
          setReviewOpen(false);
          setReviewFocus(null);
          setChatReviewSummary(null);
        }
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return;
        gitReviewAvailabilityRef.current = {
          ...gitReviewAvailabilityRef.current,
          [activeReviewCandidateUrl]: false,
        };
        setGitReviewAvailabilityByUrl(gitReviewAvailabilityRef.current);
      });
    return () => controller.abort();
  }, [activeReviewCandidateUrl, reviewRefreshToken]);
  const activeReviewUrl = activeReviewCandidateUrl && gitReviewAvailabilityByUrl[activeReviewCandidateUrl] === true
    ? activeReviewCandidateUrl
    : null;
  // Identifies the open conversation for the Knowledge Graph "Sync via LLM"
  // button — same slug/sessionId extraction the git-review candidate above
  // uses, just kept as {providerKind,slug,sessionId} instead of a URL.
  const activeKnowledgeGraphSyncTarget = useMemo(() => {
    if (chat.source !== 'local' || !activeCliProvider) return null;
    const ids = localSessionIdsFromSendUrl(sessionNav?.fetchUrl || sessionNav?.sendUrl || '');
    return ids ? { providerKind: activeCliProvider, slug: ids.slug, sessionId: ids.sessionId } : null;
  }, [chat.source, activeCliProvider, sessionNav]);
  const activeTurnBaseline = activeKey ? turnBaselinesByKey[activeKey] : undefined;
  const antigravityReadOnlyOpen = chat.source === 'antigravity' && !sessionNav && !draftSendEnabled;
  const showAgentComposerControls = isAgentCliSource(chat.source) && !antigravityReadOnlyOpen;
  const steeringEnabled = responding
    && showAgentComposerControls
    && activeSessionProvider !== 'local'
    && !!(sessionNav || draftSendEnabled);
  const reviewChangeSummary = useCallback((baselineId: string, filePath?: string) => {
    setReviewFocus({ baselineId, token: Date.now(), filePath });
    const summary = findChangeSummary(chat.messages, baselineId);
    const storedDiff = filePath && summary?.files.find((file) => file.path === filePath)?.diff;
    if (summary && (summary.scope === 'chat' || (filePath && (storedDiff || !activeReviewUrl)))) {
      setChatReviewSummary(summary);
      setReviewOpen(true);
      return;
    }
    setChatReviewSummary(null);
    setReviewOpen(true);
  }, [activeReviewUrl, chat.messages]);
  const undoChangeSummary = useCallback(async (baselineId: string) => {
    if (!activeReviewUrl) return;
    const owner = activeViewOwnerRef.current;
    const params = new URLSearchParams({ baselineId });
    const res = await apiClient.fetch(`${activeReviewUrl}${activeReviewUrl.includes('?') ? '&' : '?'}${params}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new Error(data.error || 'Could not undo changes');
    }
    setChatForOwner(owner, (c) => ({
      ...c,
      messages: markChangeSummaryUndone(c.messages, baselineId),
    }));
    setReviewRefreshToken((tick) => tick + 1);
  }, [activeReviewUrl, setChatForOwner]);

  const openPopupWebConversation = useCallback((
    source: WebConversationSource,
    conversation: WebConversationSummary,
    detail: WebConversationDetail,
    draft: string,
  ) => {
    const routeName = source === 'gemini' ? 'gemini' : 'grok';
    const url = `/api/${routeName}/conversation/${encodeURIComponent(conversation.id)}`;
    const key = `${source}:${conversation.id}`;
    openChat(key, {
      title: detail.title || conversation.name,
      meta: conversation.id,
      source,
      url,
      sendUrl: url,
      initialMessages: detail.messages,
      initialWarnings: detail.warnings,
    });
    setBrowserComposerTextCommands((current) => ({
      ...current,
      [key]: {
        token: ++browserComposerCommandSequenceRef.current,
        text: draft,
      },
    }));
  }, [openChat]);

  const browserWebConversationOpen = chat.source === 'gemini' || chat.source === 'grok-web';
  const activeBrowserWebRecovery = browserWebConversationOpen && activeKey
    ? browserWebSendRecoveries[activeKey] || null
    : null;
  const observingRemoteResume = !!remoteResumeObservation
    && remoteResumeObservation.sessionId === activeLocalIds?.sessionId
    && (!remoteResumeObservation.provider || remoteResumeObservation.provider === activeSessionProvider);
  // A history read failure is not evidence that another process owns the
  // provider thread. Keep Send fail-closed through the lifecycle gate below,
  // but show "Following external session" only for observed provider work.
  const observingExternalTurn = !responding && (
    (isAgentCliSource(chat.source) && chat.providerTurnActive === true)
    || observingRemoteResume
  );
  // An unknown lifecycle (cold open, settings not yet applied) still must not
  // grant Send, but it is not evidence of an external writer: lock the
  // composer without the "Following external session" label or thinking bubble.
  const workerLifecycleUnknownBlocksSend = !responding
    && isCodexHarnessProvider(activeSessionProvider)
    && workerTranscriptLifecycleBlocksSend(chat.providerTurnLifecycle, chat.providerTurnActive);
  const displayedChatError = activeBrowserWebRecovery
    ? chat.error || 'The previous message has not been confirmed by the provider.'
    : chat.error;
  const { visible: visibleForkLineage, heldBackCount: heldBackForkMessageCount } = forkLineagePresentation(chat);
  const displayedMessages = useMemo(
    () => chat.forkLineagePending ? null : sameConversationViewOwner(conversationView.owner, activeViewOwnerRef.current)
      ? forkLineageMessages(
          visibleForkLineage,
          rewindPreview && rewindPreview.key === activeKey && chat.messages
            ? messagesBeforeRewind(chat.messages, rewindPreview.target.identity)
            : chat.messages,
        )
      : [],
    [activeKey, visibleForkLineage, chat.forkLineagePending, chat.messages, conversationView.owner, rewindPreview],
  );
  const mergedTurns = useMemo(() => mergedTurnsFromHistory(pendingMerge.history), [pendingMerge.history]);
  const forkLineagePaging = useForkLineagePaging(chat.forkLineage, apiClient.fetch);
  const providerEarlierMessageCount = workerTranscriptUrl ? 0 : chat.page?.pageStart ?? 0;
  const combinedEarlierMessageCount = providerEarlierMessageCount + forkLineagePaging.earlierCount + heldBackForkMessageCount;
  // Older inherited pages are read only after the child's own pages run out.
  const forkEarlierMessageCount = visibleForkLineage ? forkLineagePaging.earlierCount : 0;
  const taskNotificationPendingKind = useMemo<'approval' | 'question' | null>(() => {
    if (pendingApproval) return pendingApproval.kind === 'question' ? 'question' : 'approval';
    if (responding || !displayedMessages?.length) return null;
    let lastUser = -1;
    for (let index = displayedMessages.length - 1; index >= 0; index -= 1) {
      if (displayedMessages[index].role === 'user') { lastUser = index; break; }
    }
    return displayedMessages.slice(lastUser + 1).some((message) => (
      message.role === 'assistant' && message.toolUses?.some((tool) => tool.name === 'AskUserQuestion' && parseAskUserQuestions(tool.input))
    )) ? 'question' : null;
  }, [displayedMessages, pendingApproval, responding]);
  // A new chat has no sendUrl until its first turn ends; without the identified
  // ids its own approval looks like another chat's.
  const attentionIds = activeLocalIds ?? identifiedDraftIds;
  useTaskNotificationFocusedAttention({
    conversationKey: activeKey,
    provider: activeSessionProvider && isAgentCliSource(chat.source) ? activeSessionProvider : null,
    slug: activeSessionProvider && isAgentCliSource(chat.source) ? attentionIds?.slug ?? null : null,
    sessionId: activeSessionProvider && isAgentCliSource(chat.source) ? attentionIds?.sessionId ?? null : null,
    pendingKind: taskNotificationPendingKind,
  });

  // Stable row-action callbacks for the chat transcript. The visibility
  // ternaries stay inline at the ChatView call site (a missing capability
  // must read as `undefined`, not as a no-op function); only the function
  // identities are hoisted here so memoized rows below stop re-rendering
  // on every unrelated parent render.
  const handleForkTurn = useCallback((cutoff: SessionForkMessageCutoff) => {
    if (!activeLocalIds || !activeSessionProvider) return;
    setForkSessionSource({ provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId, title: displayedChatTitle, cutoff });
  }, [activeLocalIds, activeSessionProvider, displayedChatTitle]);
  const handleForkChat = useCallback(() => {
    if (!activeLocalIds || !activeSessionProvider) return;
    setForkSessionSource({ provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId, title: displayedChatTitle });
  }, [activeLocalIds, activeSessionProvider, displayedChatTitle]);
  const handleRewindTurn = useCallback((target: SessionRewindTarget) => {
    if (!activeLocalIds || !activeSessionProvider) return;
    rewindSessionInPlace({ provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId }, target);
  }, [activeLocalIds, activeSessionProvider, rewindSessionInPlace]);
  const handleExportTurn = useCallback((turnIndex: number, turnTimestamp?: string | number) => {
    if (!activeLocalIds || !activeSessionProvider) return;
    void downloadSessionTranscript({
      slug: activeLocalIds.slug,
      sessionId: activeLocalIds.sessionId,
      provider: activeSessionProvider,
      turnIndex,
      turnTimestamp,
    }).catch((error) => window.alert(error instanceof Error ? error.message : ui('couldNotExportTheTurn')));
  }, [ui, activeLocalIds, activeSessionProvider]);

  return (
    <>
      {/* Renders nothing until an Open preview click fails; without it the
          failure is invisible and a stale path looks like a dead button. */}
      <FilePreviewErrorBar />
      {projectDirectoryChoice ? <ProjectDirectoryChoiceDialog
        projectLabel={projectDirectoryChoice.project.label}
        candidates={projectDirectoryChoice.candidates}
        onChoose={(cwd) => openProjectDraftAt(projectDirectoryChoice.project, cwd)}
        onClose={() => setProjectDirectoryChoice(null)}
      /> : null}
      {taskNotificationPermissionOnboarding}
      {sweetOnboarding.dialog}
      <NotificationToast />
      <NetworkStatusBanner />
      <ModalsContainer
        voiceApiKeySetupNotice={voiceApiKeySetupNotice}
        onDismissVoiceApiKeyNotice={() => setVoiceApiKeySetupNotice(null)}
        showSettings={showSettings}
        settingsInitialCategory={settingsInitialCategory}
        onCloseSettings={() => setShowSettings(false)}
        fontScale={fontScale}
        onChangeFontScale={updateFontScale}
        onStartVoiceAutoKeySetup={startVoiceTtsAutoKeySetup}
        selectedVoicePersona={selectedVoicePersona}
        defaultVoicePersona={defaultVoicePersona}
        voiceFilter={voiceFilter}
        voiceMode={voiceMode}
        voiceName={voiceName}
        voicePersona={voicePersona}
        hasSessionVoiceSettings={hasSessionVoiceSettings}
        activeSessionProvider={activeSessionProvider}
        activeLocalIds={activeLocalIds}
        chatCwd={chat.cwd}
        onUpdateVoiceSessionSettings={updateVoiceSessionSettings}
        onUpdateDefaultVoiceSettings={updateDefaultVoiceSettings}
        globalPermissionMode={globalPermissionMode}
        onChangeGlobalPermissionMode={setGlobalPermissionModeSetting}
        mcpModalOpen={mcpModalOpen}
        mcpModalInitialView={mcpModalInitialView}
        onCloseMcpModal={() => setMcpModalOpen(false)}
        onCreateUserMcp={startMcpCreatorSession}
        mcpProvider={activeSessionProvider === 'antigravity' ? 'antigravity' : activeSessionProvider === 'meta'
          ? 'meta'
          : assistantBrandForKey(activeKey) === 'codex' || assistantBrandForKey(activeKey) === 'openai'
            ? 'codex'
            : 'claude'}
        usageOpen={usageOpen}
        onCloseUsage={() => setUsageOpen(false)}
        builderOpen={builderOpen}
        builderTargetRequest={builderTargetRequest}
        onCloseBuilder={() => setBuilderOpen(false)}
        onOpenExternalUrl={openExternalUrl}
        onStartBuilderGithubPatSetup={startBuilderGithubPatSetup}
        onShowBuilder={() => setBuilderOpen(true)}
        onOpenGoogleConsent={openGoogleConsentInInternalBrowser}
        onOpenBuilderWorkspaceProject={(workspacePath, title, firstMessage) => {
          setBuilderOpen(false);
          openProjectChat(workspacePath, title, firstMessage);
        }}
        onOpenBuilderFromAppStore={() => {
          setAppStoreOpen(false);
          void openBuilderWithPass();
        }}
        scheduledTasksOpen={scheduledTasksOpen}
        onCloseScheduledTasks={() => setScheduledTasksOpen(false)}
        onStartNativeAutomationSetup={startNativeAutomationSetup}
        supportsConversationalAutomation={providerSupports(activeSessionProvider, 'conversationalAutomation')}
        localLlmSettingsOpen={localLlmSettingsOpen}
        onCloseLocalLlmSettings={() => setLocalLlmSettingsOpen(false)}
        localLlmStatus={localLlmStatus}
        checkingLocalLlm={checkingLocalLlm}
        localSetupBaseUrl={localSetupBaseUrl}
        localSetupApiKey={localSetupApiKey}
        localSetupSaving={localSetupSaving}
        localSetupError={localSetupError}
        localAgentOptions={agentModelOptionsByProvider.local}
        localAgentModel={agentModelByProvider.local}
        startingLocalRuntimeId={startingLocalRuntimeId}
        installPollingLocalRuntimeId={installPollingLocalRuntimeId}
        installingModel={installingLocalModel}
        onLocalModelChange={(model) => updateAgentModelForProvider('local', model)}
        onLocalBaseUrlChange={setLocalSetupBaseUrl}
        onLocalApiKeyChange={setLocalSetupApiKey}
        onSave={saveLocalLlmConfig}
        onRefresh={refreshLocalLlmStatus}
        onUseDiscoveredLocalRuntime={useDiscoveredLocalRuntime}
        onStartDiscoveredLocalRuntime={startDiscoveredLocalRuntime}
        onInstallDiscoveredLocalRuntime={installDiscoveredLocalRuntime}
        onInstallLocalRuntimeModel={installLocalRuntimeModel}
        metaModelApiSetupOpen={metaModelApiSetupOpen}
        onCloseMetaModelApiSetup={() => setMetaModelApiSetupOpen(false)}
        metaModelApiStatus={metaModelApiStatus}
        onOpenMetaLoginBrowser={openUrlInInternalBrowser}
        onCloseMetaLoginBrowser={closeInternalBrowser}
        onRefreshMetaModelApi={async () => {
          const status = await refreshMetaModelApiStatus();
          // Selecting Meta while it is unavailable intentionally opens its
          // history/setup surface, but /api/settings refuses it as a durable
          // default. Reconcile only after setup is ready and only if the user
          // has not moved to another provider while the status request ran.
          if (providerRef.current === 'meta' && metaReadyForDefault(status)) {
            await persistDefaultProvider('meta', apiClient.fetch);
          }
          await refreshAgentModels('meta').catch(() => { });
        }}
        autoUpdateEnabled={autoUpdateEnabled}
        appStoreOpen={appStoreOpen}
        onCloseAppStore={() => setAppStoreOpen(false)}
        installedVersions={installedVersions}
        skoolOutreachEnabled={skoolOutreachEnabled}
        onRefreshInstalledProducts={refreshInstalledProducts}
        onSkoolOutreachChange={async (enabled) => {
          const response = await apiClient.fetch('/api/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ skoolOutreachEnabled: enabled }),
          });
          if (!response.ok) {
            const payload = await response.json().catch(() => ({}));
            throw new Error(payload.error || 'Could not update Skool outreach.');
          }
          const settings = await response.json();
          setSkoolOutreachEnabled(settings.skoolOutreachEnabled === true);
        }}
        onOpenInternalBrowserFromAppStore={openUrlFromAppStore}
        appStoreCheckoutCompletion={appStoreCheckoutCompletion}
        onFinishAppStoreCheckoutRefresh={finishAppStoreCheckoutRefresh}
        onOpenAppStoreCheckout={(url) => handoffAppStoreCheckout({
          url,
          browserWasOpen: browserOpen,
          navigate: openUrlInInternalBrowser,
          setBrowserOpen,
          setAppStoreOpen,
          setCheckoutPending: (pending) => { appStoreCheckoutPendingRef.current = pending; },
        })}
        postizCaptureCompletion={postizCaptureCompletion}
        onPostizCaptureConsumed={() => setPostizCaptureCompletion(null)}
        crmOauthCaptureCompletion={crmOauthCaptureCompletion}
        onCrmOauthCaptureConsumed={() => setCrmOauthCaptureCompletion(null)}
        crmDesktopError={crmDesktopError}
        onCrmDesktopErrorConsumed={() => setCrmDesktopError(null)}
        globalSearchOpen={globalSearchOpen}
        onCloseGlobalSearch={() => setGlobalSearchOpen(false)}
        onOpenConversationFromRef={openConversationFromRef}
        onOpenWebConversation={openSideChatConversation}
      />
      {forkSessionSource ? (
        <ForkSessionDialog
          source={forkSessionSource}
          onClose={() => setForkSessionSource(null)}
          onPrepared={acceptPreparedForkDraft}
        />
      ) : null}
      {continueSessionSource ? (
        <ContinueSessionDialog
          source={continueSessionSource}
          onClose={() => setContinueSessionSource(null)}
          onPrepared={acceptContinuation}
        />
      ) : null}
      <QuotaContinuationCoordinator onPrepared={acceptContinuation} busy={responding || sessionWorking || !!observingExternalTurn || chat.loading} conversationKey={activeKey} />
      {sidebarOpen && (
      <div
        id="sidebar"
        style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
      >
        <div id="sidebar-brand" className={sidebarWidth < 320 ? 'narrow' : undefined}>
          <img className="brand-icon" src={ACTIVE_PRODUCT_PROFILE.branding.appIcon} alt={ACTIVE_PRODUCT_PROFILE.branding.appIconAlt} />
          <h1 title={ACTIVE_PRODUCT_PROFILE.marketingName}>{ACTIVE_PRODUCT_PROFILE.marketingName}</h1>
          <button
            type="button"
            className="brand-about-btn"
            onClick={() => setGlobalSearchOpen(true)}
            title={t_sidebar('searchShortcut', { shortcut: globalSearchShortcut })}
            aria-label={t_sidebar('globalSearch')}
          >
            <Search size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="brand-about-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label={t_sidebar('hideProjectSidebar')}
            title={t_sidebar('hideProjectSidebar')}
          >
            <PanelLeftClose size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
          <div className="brand-more">
            <button
              type="button"
              className="brand-about-btn"
              onClick={() => setMoreMenuOpen((o) => !o)}
              title={ui('more')}
              aria-label={t_sidebar('moreOptions')}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
            >
              <Menu size={15} strokeWidth={2.3} aria-hidden="true" />
            </button>
            {moreMenuOpen && (
              <>
                <div className="brand-more-overlay" onClick={() => setMoreMenuOpen(false)} />
                <div className="brand-more-menu" role="menu">
                  <Link
                    className="brand-more-item"
                    href="/knowledge"
                    prefetch
                    role="menuitem"
                    onClick={() => setMoreMenuOpen(false)}
                  >
                    <Network size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('knowledgeGraph')}
                  </Link>
                  <Link
                    className="brand-more-item"
                    // Deep-linked to the open conversation's project so the panel
                    // opens showing exactly what this session would recall.
                    href={activeLocalIds?.slug ? `/memory?project=${encodeURIComponent(activeLocalIds.slug)}` : '/memory'}
                    prefetch
                    role="menuitem"
                    onClick={() => setMoreMenuOpen(false)}
                  >
                    <Brain size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('memory')}
                  </Link>
                  <Link
                    className="brand-more-item"
                    href="/council"
                    prefetch
                    role="menuitem"
                    onClick={() => setMoreMenuOpen(false)}
                  >
                    <Landmark size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('council')}
                  </Link>
                  <div className="brand-more-sep" role="separator" />
                  <button
                    type="button"
                    className="brand-more-item"
                    role="menuitem"
                    onClick={() => { setTheme((t) => (t === 'dark' ? 'light' : 'dark')); setMoreMenuOpen(false); }}
                  >
                    {theme === 'dark'
                      ? <><Sun size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('lightTheme')}</>
                      : <><Moon size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('darkTheme')}</>}
                  </button>
                  <button
                    type="button"
                    className="brand-more-item"
                    role="menuitem"
                    onClick={() => { setSettingsInitialCategory(undefined); setShowSettings(true); setMoreMenuOpen(false); }}
                  >
                    <Settings size={15} strokeWidth={2.2} aria-hidden="true" /> {t_sidebar('settings')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <ProviderSelector
          provider={provider}
          setProvider={setProvider}
          disabled={sendPreparing}
          metaStatus={metaModelApiStatus}
          metaStatusPhase={metaModelApiStatusPhase}
          onOpenMetaSetup={() => setMetaModelApiSetupOpen(true)}
        />

        <div className="tab-bar">
          {messengerInstalled && (
            /* A real tab button like Local CLI beside it: the messenger tab was
               historically a plain div, so it could not be reached by keyboard
               or announced as a tab. */
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'autoreply'}
              className={`tab ${providerTabClass(provider)}${tab === 'autoreply' ? ' active' : ''}`}
              onClick={() => setTab('autoreply')}
            >
              {t_sidebar('autoReply')}
            </button>
          )}
          {sidebarSource && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              className={`tab ${providerTabClass(provider)}${tab === 'chat' ? ' active' : ''}`}
              onClick={() => setTab('chat')}
            >
              {t_sidebar('chat')}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'local'}
            className={`tab ${providerTabClass(provider)}${tab === 'local' ? ' active' : ''}`}
            onClick={() => setTab('local')}
          >
            {provider === 'antigravity'
              ? 'Antigravity CLI'
              : provider === 'meta'
                ? ui('metaChats')
              : provider === 'grok'
                ? 'Grok CLI'
                : provider === 'kimi'
                  ? 'Kimi CLI'
                  : ui('localCLI')}
          </button>
          {callbot.installed && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'callbot'}
              className={`tab ${providerTabClass(provider)}${tab === 'callbot' ? ' active' : ''}`}
              onClick={() => setTab('callbot')}
            >
              CallBot
            </button>
          )}
        </div>

        {nativeAutomationsAvailable && (
          <button
            type="button"
            className={`sidebar-scheduled-entry${scheduledTasksOpen ? ' active' : ''}`}
            onClick={() => setScheduledTasksOpen(true)}
            aria-haspopup="dialog"
          >
            <CalendarClock size={16} strokeWidth={2.2} aria-hidden="true" />
            <span>{t_sidebar('scheduled')}</span>
          </button>
        )}

        <RecentsHeading label={t_sidebar('recents')} actionSlotRef={setRecentsActionSlot} />

        <div id="sidebar-body">
          {messengerInstalled && (
            <div style={{ display: tab === 'autoreply' ? 'block' : 'none' }}>
              <GmailThreadsGroup
                active={tab === 'autoreply'}
                installed={installedProducts[GMAIL_AUTO_REPLY_APP_ID] === true}
                onShown={setGmailThreadsShown}
              />
              <LocalPanel
                projects={messengerProjects}
                error={projectsError}
                onRetry={retryProjects}
                emptyText={gmailThreadsShown ? '' : t_sidebar('emptyAutoReply')}
                activeKey={activeKey}
                openChat={openChat}
                provider={provider}
                onNewSession={openProjectDraft}
                onSessionDeleted={handleSessionDeleted}
                onProjectDirectoryDeleted={handleProjectDirectoryDeleted}
                sessionAttention={sessionAttention}
                projectPages={projectPages}
                onLoadMoreSessions={loadMoreProjectSessions}
                onRetryLoadMoreSessions={retryProjectSessions}
              />
            </div>
          )}
          {sidebarSource && (
            <div style={{ display: tab === 'chat' ? 'block' : 'none' }}>
              <ChatPanel
                active={tab === 'chat'}
                source={sidebarSource}
                onGrokLogin={() => openWebConversationLogin('grok-web', 'https://grok.com/')}
                activeKey={activeKey}
                openChat={openChat}
                onOpenWebConversation={openSideChatConversation}
              />
            </div>
          )}
          {tab === 'callbot' && (
            <CallbotSessionsPanel sessions={callbot.sessions} failed={callbot.failed} onRetry={callbot.reload}
              openId={callbot.openId} onOpen={callbot.setOpenId} />
          )}
          <div style={{ display: tab === 'local' ? 'block' : 'none' }}>
            <NewLocalSession openAgentDraft={openAgentDraft} provider={provider} onNewFolder={startNewFolder} />
            <LocalPanel
              projects={localProjects}
              unlocatedPendingSessions={localSidebar.unlocated}
              error={projectsError}
              onRetry={retryProjects}
              emptyText={provider === 'meta' ? 'No Meta chats yet.' : provider === 'antigravity' ? 'No Antigravity conversations found.' : provider === 'grok' ? 'No Grok conversations found.' : provider === 'kimi' ? 'No Kimi conversations found.' : 'No local CLI sessions found.'}
              activeKey={activeKey}
              openChat={openChat}
              provider={provider}
              onNewSession={openProjectDraft}
              onSessionDeleted={handleSessionDeleted}
              onProjectNameChanged={handleProjectNameChanged}
              onSessionNameChanged={handleSessionNameChanged}
              onCatalogRefreshNeeded={retryProjects}
              onForkSession={setForkSessionSource}
              onContinueSession={setContinueSessionSource}
              onProjectDirectoryDeleted={handleProjectDirectoryDeleted}
              showBuilderWorkspace={installedProducts[CORTEX_BUILDER_PRODUCT_ID] === true}
              onOpenBuilder={(request) => {
                // A project's badge opens Builder on its target: Cortex, or that mini app.
                // On the open session's project that means the app this session builds.
                const target = request?.target;
                if (target?.kind === 'miniapp' && miniAppHtmlPath && miniAppCwd && target.slug === projectSlugForCwd(miniAppCwd)) {
                  openMiniAppInBuilder();
                  return;
                }
                setBuilderTargetRequest(target ? { ...target, nonce: Date.now() } : null);
                void openBuilderWithPass();
              }}
              showOpenbotWorkspace={installedProducts[OPENBOT_PRODUCT_ID] === true}
              onOpenOpenbot={openOpenbotFromBadge}
              activeCwd={chat.source === 'local' ? chat.cwd : undefined}
              source={cliSourceForProvider(provider)}
              readOnly={localSessionReadOnly(provider)}
              workingSessionKeys={workingSessionKeys}
              unseenFinishedSessionKeys={unseenFinishedSessionKeys}
              sessionAttention={sessionAttention}
              onOpenPopup={typeof window !== 'undefined' && window.claudeSessions?.chatPopup?.open ? openChatPopup : undefined}
              pinsEnabled
              onForkInfoChange={handleForkInfoChange}
              collapseAllSlot={tab === 'local' ? recentsActionSlot : null}
              pinsRefreshKey={catalogGeneration}
              projectPages={projectPages}
              onLoadMoreSessions={loadMoreProjectSessions}
              onRetryLoadMoreSessions={retryProjectSessions}
              onToggleProjectPin={toggleProjectPin}
              onMoveProjectPin={moveProjectPin}
              notificationRevealRequest={taskNotificationRevealRequest}
              onNotificationRevealHandled={finishTaskNotificationSidebarReveal}
            />
          </div>
        </div>

        <BotControl
          whatsappVisible={whatsappPanelVisible}
          accountantInstalled={accountantInstalled}
          telegramVisible={telegramPanelVisible && telegramInstalled}
          gmailVisible={installedProducts[GMAIL_AUTO_REPLY_APP_ID] === true}
          remoteResumeVisible={remoteResumePanelVisible}
          activeLocalSession={activeLocalSession}
          accountRefreshSignal={accountRefreshSignal}
        />

        <ProductNavigationEntries />
        <button
          type="button"
          className={`appstore-launch${appStoreOpen ? ' active' : ''}`}
          onClick={() => setAppStoreOpen((open) => !open)}
          aria-pressed={appStoreOpen}
        >
          <span className="appstore-launch-icon" aria-hidden="true">
            <Store size={17} strokeWidth={2.4} />
          </span>
          <span className="appstore-launch-label">{t_sidebar('appStore')}</span>
        </button>
      </div>
      )}
      {sidebarOpen && (
        <div
          className="sidebar-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label={t_sidebar('resizeSidebar')}
          title={ui('resizeProjectSidebarDoubleClickToReset')}
          onPointerDown={startSidebarResize}
          onDoubleClick={() => {
            setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
            saveStoredNumber(SIDEBAR_WIDTH_STORAGE_KEY, SIDEBAR_DEFAULT_WIDTH);
          }}
        />
      )}

      {workerTranscriptUrl && (
        <WorkerTranscriptChatBridge
          url={workerTranscriptUrl}
          conversationKey={activeKey}
          navigationEpoch={openChatRequestRef.current}
          sendEpoch={responding ? 1 : 0}
          settingsReady={openingSettingsEpoch !== openChatRequestRef.current}
          onReadError={applyWorkerTranscriptReadError}
          onSnapshot={applyWorkerTranscriptSnapshot}
        />
      )}
      {callbot.open && <CallbotChatPane session={callbot.open} />}
      {/* Hidden, not unmounted, so its terminal and browser survive. */}
      <div style={{ display: callbot.open ? 'none' : 'contents' }}>
      <WorkspaceSplitPane
        workbenchRef={workbenchRef}
        workspaceRef={workspaceRef}
        workbenchOwnerKey={sessionWorkbenchOwner}
        workbenchCwd={chat.cwd}
        terminalOpen={terminalOpen}
        browserOpen={browserOpen}
        simulatorOpen={simulatorOpen}
        simulatorOwner={activeMobileEmulatorOwner}
        browserDockWidth={browserDockWidth}
        onBrowserSnapshotChange={handleBrowserSnapshotChange}
        nativeViewOcclusionCount={nativeViewOcclusionCount}
        startBrowserDockResize={startBrowserDockResize}
        resetBrowserDockWidth={() => {
          setBrowserDockWidth(BROWSER_DOCK_DEFAULT_WIDTH);
          saveStoredNumber(BROWSER_DOCK_WIDTH_STORAGE_KEY, BROWSER_DOCK_DEFAULT_WIDTH);
        }}
        onBrowserOpenChange={setBrowserOpen}
        onTerminalOpenChange={setTerminalOpen}
        onSimulatorOpenChange={setSimulatorOpen}
        onOpenChanges={() => setReviewOpen(true)}
        onOpenMoreTools={() => setMoreMenuOpen(true)}
      >
        <ChatView
          onOpenWebUrl={openUrlInInternalBrowser}
            title={activeGeneratedTitle ?? displayedChatTitle}
            titlePending={activeTitlePending}
            onRenameTitle={renameActiveTitle}
            meta={chat.meta}
            source={chat.source}
            assistantBrand={assistantBrandForKey(activeKey)}
            provider={activeSessionProvider === 'antigravity' ? activeSessionProvider : activeCliProvider}
            installedAppSource={installedAppSource}
            perspectiveTarget={activeLocalIds && (activeSessionProvider === 'claude' || activeSessionProvider === 'codex')
              ? { provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId }
              : null}
            // One project bar per session: a Cortex Builder session shows its
            // dev app; any other CLI session shows the Mini app it builds, if any.
            composerProjectActions={<SessionAppsToolbar
              // Prefixed: the composer footer already keys a sibling by the session.
              key={`apps:${activeKey ?? ''}`}
              builderInstalled={builderInstalled}
              cwd={chat.cwd}
              sessionApp={miniAppSession ? { path: miniAppSession.path, name: miniAppSession.appName } : null}
              cortexSession={builderSessionActive}
              hasConversation={!!chat.messages?.length}
              responding={responding || chat.loading}
              host={{
                resumeChat: (target) => window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: target })),
                openChat: openProjectChat,
                send: composerSend ? (text) => { void composerSend(text); } : null,
                sessionId: installedAppSource?.sessionId ?? null,
                sessionDeleted: (session) => handleSessionDeleted(`${session.provider}:${cliSourceForProvider(session.provider as Provider)}:${session.slug}:${session.sessionId}`, session.slug, session.sessionId),
              }}
              onOpenBuilder={builderInstalled ? openMiniAppPathInBuilder : null}
              onOpenCortexBuilder={() => { setBuilderTargetRequest({ kind: 'cortex', nonce: Date.now() }); void openBuilderWithPass(); }}
            >{builderDevBar && builderStatus ? (
              <BuilderSessionBar
                status={builderStatus}
                onOpenChanges={() => { setChatReviewSummary(null); setReviewFocus(null); setReviewOpen(true); }}
                onOpenBuilder={() => void openBuilderWithPass()}
              />
            ) : miniAppSession ? <MiniAppSessionBar
              session={miniAppSession}
              cwd={chat.cwd}
              disabled={responding || chat.loading}
              onOpenBuilder={builderInstalled ? openMiniAppInBuilder : null}
              onAskAgent={composerSend && !responding && !chat.loading ? (text) => { void composerSend(text); } : null}
            /> : null}</SessionAppsToolbar>}
            composerFooter={<ComposerQuota provider={activeCliProvider} model={activeAgentModel} responding={responding} />}
            // A project session's line under the session name. Builder: release
            // status, or the release / dev-app progress. Mini app: its run
            // state and launch steps. Both open Builder on the project.
            headerSubline={builderSessionActive ? (
              <BuilderStatusBadge
                status={builderStatus}
                onOpen={() => void openBuilderWithPass()}
              />
            ) : miniAppSession ? <MiniAppStatusLine session={miniAppSession} onOpenBuilder={builderInstalled ? openMiniAppInBuilder : null} /> : undefined}
            composerNotice={<>
            {chat.forkLineage && activeKey?.startsWith('draft:') && !responding ? (
              <DiscardForkDraftButton parentTitle={chat.forkLineage.source.title} onDiscard={discardForkDraft} />
            ) : restartDraft && restartDraft.draftKey === activeKey && !responding ? (
              <DiscardForkDraftButton parentTitle={restartDraft.original.base.title} onDiscard={cancelRestartDraft} />
            ) : rewindPreview && rewindPreview.key === activeKey && !responding ? (
              <DiscardForkDraftButton parentTitle={chat.title} onDiscard={cancelRewindPreview} variant="rewind" />
            ) : null}
            <DiskSpaceBanner enabled={!!activeCliProvider} responding={responding} onOpenAppStorage={openStorageSettingsInApp} />
            {/* Hidden only while the folder access error card is on screen (it says the same). */}
            <FolderAccessBanner cwd={chat.cwd} enabled={isAgentCliSource(chat.source) && !(chat.error && chat.errorCode === FOLDER_ACCESS_DENIED_CODE)} />
            <QuotaSwitchBanner provider={activeCliProvider} model={activeAgentModel} responding={responding} conversationKey={activeKey}
              switchDisabled={responding || sessionWorking || !!observingExternalTurn || workerLifecycleUnknownBlocksSend || chat.loading || !sessionAuxiliaryReady}
              onOpenInternalBrowser={openUrlInInternalBrowser}
              onCloseInternalBrowser={closeInternalBrowser}
              onSwitch={activeLocalIds && activeSessionProvider && isAgentCliSource(chat.source) ? async (targetProvider, signal) => {
                const draft = await prepareQuotaContinuation({ provider: activeSessionProvider, ...activeLocalIds, title: chat.title }, targetProvider, signal);
                if (!signal.aborted && activeKeyRef.current === activeKey) acceptContinuation(draft);
              } : undefined} /></>}
            voiceProvider={isAgentCliSource(chat.source) ? activeSessionProvider : undefined}
            voiceSlug={isAgentCliSource(chat.source) ? activeLocalIds?.slug : undefined}
            voiceNarration={voiceNarration}
            voiceMode={activeSessionProvider && isAgentCliSource(chat.source) ? voiceMode : undefined}
            voiceName={activeSessionProvider && isAgentCliSource(chat.source) ? voiceName : null}
            voiceFilter={activeSessionProvider && isAgentCliSource(chat.source) ? voiceFilter : undefined}
            voicePersona={activeSessionProvider && isAgentCliSource(chat.source) ? selectedVoicePersona : undefined}
            liveVoiceRequest={sweetOnboarding.liveVoiceRequest}
            ponytailMode={isAgentCliSource(chat.source) ? ponytailMode : undefined}
            voiceDraftIdRef={voiceDraftIdRef}
            voiceComputerSaving={savingComputerControl}
            voiceComputerControl={isAgentCliSource(chat.source) ? computerControlEnabled : false}
            voiceComputerBackend={computerBackend}
            onEnableComputerControlForVoice={isAgentCliSource(chat.source) ? () => setComputerControlSetting(true) : undefined}
            diveBlockedReason={divePreflight.block}
            diveAccessBusy={diveAccessBusy}
            onRequestDiveAccess={requestDiveAccess}
            voiceObsidian={isAgentCliSource(chat.source) ? obsidianEnabled : false}
            voiceCapforge={isAgentCliSource(chat.source) ? capforgeEnabled : false}
            voiceSessionId={isAgentCliSource(chat.source) ? activeLocalIds?.sessionId : null}
            backgroundTaskSession={isAgentCliSource(chat.source) ? activeLocalIds ?? identifiedDraftIds : null}
            voiceCwd={chat.cwd}
            onRealtimeVoiceTurnCompleted={refreshRealtimeVoiceTranscript}
            onRealtimeVoiceCallStopped={refreshRealtimeVoiceTranscript}
            onRealtimeVoiceThreadStarted={adoptRealtimeVoiceThread}
            onRealtimeBrowserOpened={() => setBrowserOpen(true)}
            sessionMetadataReady={(!activeLocalIds || sessionAuxiliaryReady) && !workerLifecycleUnknownBlocksSend}
            onForkTurn={activeLocalIds && activeSessionProvider && isAgentCliSource(chat.source) && !responding && !sessionWorking && !observingExternalTurn && !workerLifecycleUnknownBlocksSend && !chat.loading
              ? handleForkTurn
              : undefined}
            onForkChat={activeLocalIds && activeSessionProvider && isAgentCliSource(chat.source) && !chat.loading
              ? handleForkChat
              : undefined}
            onRewindTurn={activeLocalIds && activeSessionProvider && SESSION_REWIND_IN_PLACE[activeSessionProvider] && isAgentCliSource(chat.source) && !responding && !sessionWorking && !observingExternalTurn && !workerLifecycleUnknownBlocksSend && !chat.loading
              ? handleRewindTurn
              : undefined}
            onExportTurn={activeLocalIds && activeSessionProvider && isAgentCliSource(chat.source)
              ? handleExportTurn
              : undefined}
            onRealtimeVoiceApproval={receiveRealtimeVoiceApproval}
            skills={
              activeSessionProvider && supportsMcpManager(activeSessionProvider)
                ? skillsByProvider[activeSessionProvider]
                : undefined
            }
            onRefreshSkills={() =>
              activeSessionProvider && supportsMcpManager(activeSessionProvider) ? refreshSkills(activeSessionProvider).catch(() => { }) : undefined
            }
            onOpenMcp={() => {
              setMcpModalInitialView('mcp');
              setMcpModalOpen(true);
            }}
            onOpenPlugin={() => {
              setMcpModalInitialView('plugins');
              setMcpModalOpen(true);
            }}
            messages={displayedMessages}
            readOnlyMessageCount={visibleForkLineage?.inheritedMessages.length ?? 0}
            mergedTurns={mergedTurns}
            conversationKey={activeKey}
            conversationEpoch={activeViewOwner.epoch}
            composerAdoptionKey={composerAdoptionKey}
            earlierMessageCount={chat.page || chat.forkLineage ? combinedEarlierMessageCount : undefined}
            hasEarlierMessages={workerHasEarlier || forkEarlierMessageCount > 0}
            loadingEarlierMessages={workerLoadingEarlier || chat.page?.loadingEarlier || forkLineagePaging.loading}
            historyLoadProgress={workerHistoryLoadProgress}
            onLoadEarlierMessages={workerHasEarlier
              ? async () => {
                const current = workerLoadEarlierRef.current;
                return current && sameConversationViewOwner(current.owner, activeViewOwnerRef.current)
                  ? current.load()
                  : false;
              }
              : providerEarlierMessageCount > 0
                ? loadEarlierMessages
                : forkEarlierMessageCount > 0
                  ? async () => {
                    const next = await forkLineagePaging.loadEarlier();
                    if (!next) return false;
                    setChatForOwner(activeViewOwner, (current) => current.forkLineage?.forkId === next.forkId
                      ? { ...current, forkLineage: next }
                      : current);
                    return true;
                  }
                  : undefined}
            loading={chat.loading || chat.forkLineagePending === true}
            error={displayedChatError}
            errorContext={chatErrorContext}
            onSelfFixError={displayedChatError && chat.sessionLoadError && activeSessionProvider && isAgentCliSource(chat.source) ? selfFixChatError : undefined}
            inlineErrorContent={!!activeBrowserWebRecovery}
            turnNotice={chat.turnLimit && !responding && !sendPreparing ? (
              <TurnLimitNotice
                code={chat.turnLimit.code}
                detail={chat.turnLimit.message}
                compacting={contextUsage?.compacting}
                compactError={contextUsage?.compactError}
                onCompactAndRetry={contextUsage?.canCompact && composerSend ? () => void retryAfterTurnLimit(true) : undefined}
                onRetry={composerSend ? () => void retryAfterTurnLimit(false) : undefined}
                onNewChat={chat.cwd ? () => openProjectChat(chat.cwd!) : undefined}
                onDismiss={() => setChatForOwner(activeViewOwner, (current) => ({ ...current, turnLimit: undefined }))}
              />
            ) : undefined}
            errorContent={displayedChatError && reaMcpIncident ? (
              <FeatureErrorBlock
                message={displayedChatError}
                target={reaMcpIncident.target}
                reference={{ incidentId: reaMcpIncident.incidentId, target: reaMcpIncident.target }}
                operation="REA MCP runtime"
              />
            ) : displayedChatError && metaSetupError ? (
              <MetaModelApiSessionError
                message={displayedChatError}
                onOpenSettings={() => setMetaModelApiSetupOpen(true)}
              />
            ) : displayedChatError && browserWebConversationOpen ? (
              <WebHistoryConversationError
                message={displayedChatError}
                productName={chat.source === 'gemini' ? 'Gemini' : 'Grok.com'}
                actionUrl={chat.actionUrl}
                onOpenLogin={(url) => openWebConversationLogin(chat.source === 'gemini' ? 'gemini' : 'grok-web', url)}
                onRetry={activeBrowserWebRecovery
                  ? () => void reconcileBrowserWebRecovery(activeBrowserWebRecovery)
                  : activeKey && chat.retryUrl ? () => openChat(activeKey, {
                    title: chat.title,
                    meta: chat.meta,
                    source: chat.source,
                    url: chat.retryUrl!,
                    sendUrl: chat.retryUrl!,
                  }) : undefined}
                retryLabel={activeBrowserWebRecovery ? 'Reconcile' : 'Retry'}
                retrying={!!activeBrowserWebRecovery && browserWebRecoveryBusyKeys[activeBrowserWebRecovery.key] === true}
                onUseDraft={activeBrowserWebRecovery
                  ? () => resolveBrowserWebRecovery(activeBrowserWebRecovery, 'restore')
                  : undefined}
                onMarkAccepted={activeBrowserWebRecovery
                  ? () => resolveBrowserWebRecovery(activeBrowserWebRecovery, 'accepted')
                  : undefined}
              />
            ) : undefined}
            transcriptWarnings={workerReadError ? [...(chat.warnings || []), workerReadError] : chat.warnings}
            statusBadge={pendingMerge.merges.length > 0 && activeSessionProvider ? (
              <PendingMergeBanner merges={pendingMerge.merges} parentProvider={activeSessionProvider} onDiscard={(forkId) => void pendingMerge.discard(forkId)} />
            ) : undefined}
            floatingContent={(
              <>
                <ChatGptPopup
                  open={activeSideChat === 'chatgpt' && sideChatOpen}
                  requestedConversation={sideChatConversationRequests.chatgpt ?? null}
                  activeKey={activeKey}
                  mainChatBusy={sendPreparing || responding}
                  openChat={openChat}
                  openDraftChat={openDraftChat}
                  onClose={() => setSideChatOpen(false)}
                  onToggleUsage={() => setUsageOpen(true)}
                  conversationImports={conversationImports}
                  onSetImportOpen={setConversationImportOpen}
                  onSetImportProvider={setConversationImportProvider}
                  onChooseImportFolder={chooseConversationImportTargetDirectory}
                  onRunImport={runConversationImport}
                  onOpenImportDraft={openImportedConversationResult}
                  onViewConversationChange={(conversationId) => setSideChatImportConversation('chatgpt', conversationId)}
                  onOpenInternalBrowser={openUrlInInternalBrowser}
                  anchorRef={sideChatAnchorRef}
                />
                <ClaudePopup
                  open={activeSideChat === 'claude' && sideChatOpen}
                  requestedConversation={sideChatConversationRequests.claude ?? null}
                  activeKey={activeKey}
                  mainChatBusy={sendPreparing || responding}
                  openChat={openChat}
                  openDraftChat={openDraftChat}
                  onClose={() => setSideChatOpen(false)}
                  onToggleUsage={() => setUsageOpen(true)}
                  conversationImports={conversationImports}
                  onSetImportOpen={setConversationImportOpen}
                  onSetImportProvider={setConversationImportProvider}
                  onChooseImportFolder={chooseConversationImportTargetDirectory}
                  onRunImport={runConversationImport}
                  onOpenImportDraft={openImportedConversationResult}
                  onViewConversationChange={(conversationId) => setSideChatImportConversation('claude', conversationId)}
                  onOpenInternalBrowser={openUrlInInternalBrowser}
                  anchorRef={sideChatAnchorRef}
                />
                <WebConversationPopup
                  active={activeSideChat === 'gemini'}
                  open={sideChatOpen}
                  source="gemini"
                  requestedConversation={sideChatConversationRequests.gemini ?? null}
                  activeKey={activeKey}
                  mainChatBusy={sendPreparing || responding}
                  unconfirmedConversationKeys={browserWebSendRecoveries}
                  onClose={() => setSideChatOpen(false)}
                  onOpenConversation={(conversation, detail, draft) => openPopupWebConversation('gemini', conversation, detail, draft)}
                  onViewConversationChange={(conversationId) => setSideChatImportConversation('gemini', conversationId)}
                  renderConversationImportControl={({ source, conversationId, disabled }) => (
                    <ContinueInCliButton
                      source={source}
                      conversationId={conversationId}
                      disabled={disabled}
                      operation={conversationImports[conversationImportKey(source, conversationId)] || null}
                      onSetOpen={setConversationImportOpen}
                      onSetProvider={setConversationImportProvider}
                      onChooseFolder={chooseConversationImportTargetDirectory}
                      onRunImport={runConversationImport}
                      onOpenDraft={openImportedConversationResult}
                      compact
                    />
                  )}
                  onOpenLogin={(url) => openWebConversationLogin('gemini', url)}
                  onOpenInternalBrowser={openUrlInInternalBrowser}
                  onToggleUsage={() => setUsageOpen(true)}
                  launcherRef={sideChatAnchorRef}
                />
                <WebConversationPopup
                  active={activeSideChat === 'grok-web'}
                  open={sideChatOpen}
                  source="grok-web"
                  requestedConversation={sideChatConversationRequests['grok-web'] ?? null}
                  activeKey={activeKey}
                  mainChatBusy={sendPreparing || responding}
                  unconfirmedConversationKeys={browserWebSendRecoveries}
                  onClose={() => setSideChatOpen(false)}
                  onOpenConversation={(conversation, detail, draft) => openPopupWebConversation('grok-web', conversation, detail, draft)}
                  onViewConversationChange={(conversationId) => setSideChatImportConversation('grok-web', conversationId)}
                  renderConversationImportControl={({ source, conversationId, disabled }) => (
                    <ContinueInCliButton
                      source={source}
                      conversationId={conversationId}
                      disabled={disabled}
                      operation={conversationImports[conversationImportKey(source, conversationId)] || null}
                      onSetOpen={setConversationImportOpen}
                      onSetProvider={setConversationImportProvider}
                      onChooseFolder={chooseConversationImportTargetDirectory}
                      onRunImport={runConversationImport}
                      onOpenDraft={openImportedConversationResult}
                      compact
                    />
                  )}
                  onOpenLogin={(url) => openWebConversationLogin('grok-web', url)}
                  onOpenInternalBrowser={openUrlInInternalBrowser}
                  onToggleUsage={() => setUsageOpen(true)}
                  launcherRef={sideChatAnchorRef}
                />
                <ConversationImportFloatingStack
                  operations={floatingConversationImports}
                  onSetOpen={setConversationImportOpen}
                  onSetProvider={setConversationImportProvider}
                  onChooseFolder={chooseConversationImportTargetDirectory}
                  onRunImport={runConversationImport}
                  onOpenDraft={openImportedConversationResult}
                  onDismiss={dismissConversationImport}
                />
                {/* The Builder overlay covers the chat, and the floating launcher
                    would sit on top of its footer buttons. */}
                <DotsDock
                  covered={sideChatOpen || builderOpen}
                  onOpen={() => setSideChatOpen(false)}
                  renderLauncher={(dot) => !sideChatOpen && !builderOpen ? (
                    <SideChatLauncher
                      leading={tab === 'local' && activeLocalIds ? (
                        <AppProgramIndicator slug={activeLocalIds.slug} sessionId={activeLocalIds.sessionId} />
                      ) : null}
                      selected={activeSideChat}
                      dot={dot}
                      onSelect={selectSideChat}
                      onOpenCurrent={() => setSideChatOpen(true)}
                      anchorRef={sideChatAnchorRef}
                    />
                  ) : null}
                />
              </>
            )}
            onSendMessage={composerSend}
            composerDisabled={!!activeBrowserWebRecovery || activeAgentConfigSaving || workerLifecycleUnknownBlocksSend || (isCodexHarnessProvider(activeSessionProvider) && chat.loading)}
            composerTextCommand={activeKey ? browserComposerTextCommands[activeKey] : undefined}
            onComposerTextCommandConsumed={consumeBrowserComposerTextCommand}
            attachmentsEnabled={chat.source !== 'gemini' && chat.source !== 'grok-web'}
            responding={responding}
            sendPreparing={sendPreparing}
            observingExternalTurn={observingExternalTurn}
            sessionWorking={sessionWorking}
            onStopStreaming={chat.source === 'gemini' || chat.source === 'grok-web' ? undefined : stopStreaming}
            steeringEnabled={steeringEnabled}
            steeringState={steeringState}
            steeringError={steeringError}
            onSteerMessage={steeringEnabled ? steerMessage : undefined}
            hideThinkingBubble={streamingReply}
            goalLiveStatus={showAgentComposerControls ? goalLiveStatus : null}
            chatDisabledReason={
              chat.source === 'cowork'
                ? 'Resuming Cowork sessions is not supported — continue this conversation in Claude Desktop.'
                : antigravityReadOnlyOpen
                  ? 'Imported Antigravity app transcripts are read-only. Start a new Antigravity CLI session to chat from Cortex.'
                : undefined
            }
            inputGate={providerAuthCardBlocking ? (
              <ProviderAuthCard
                autoStartLogin={sweetOnboarding.autoStartLogin}
                providerApiKeyAttention={providerApiKeyAttention}
                onOpenProviderAuthSettings={() => {
                  setProviderApiKeyAttention(null);
                  setSettingsInitialCategory('accounts');
                  setShowSettings(true);
                }}
                metaModelApiSendBlocked={metaModelApiSendBlocked}
                metaModelApiStatusPhase={metaModelApiStatusPhase}
                metaModelApiStatus={metaModelApiStatus}
                metaModelApiStatusError={metaModelApiStatusError}
                onRetryMetaModelApi={() => {
                  void refreshMetaModelApiStatus()
                    .then((nextStatus) => {
                      if (nextStatus.enabled && nextStatus.configured) {
                        void refreshAgentModels('meta').catch(() => { });
                      }
                    })
                    .catch(() => { });
                }}
                onOpenMetaSettings={() => setMetaModelApiSetupOpen(true)}
                claudeCliSendBlocked={claudeCliSendBlocked}
                checkingClaudeCliLogin={checkingClaudeCliLogin}
                onOpenInternalBrowser={openUrlInInternalBrowser}
                onCloseInternalBrowser={closeInternalBrowser}
                onClaudeLoggedIn={() => {
                  setClaudeCliLoginRequired(false);
                  setChat((c) => ({ ...c, error: null }));
                  refreshClaudeCliLoginStatus();
                  setAccountRefreshSignal((n) => n + 1);
                }}
                codexCliSendBlocked={codexCliSendBlocked}
                checkingCodexCliLogin={checkingCodexCliLogin}
                onCodexLoggedIn={() => {
                  setCodexCliLoginRequired(false);
                  setChat((c) => ({ ...c, error: null }));
                  refreshCodexCliLoginStatus();
                  setAccountRefreshSignal((n) => n + 1);
                }}
                antigravityCliMissing={antigravityCliMissing}
                antigravityCliNeedsLogin={antigravityCliNeedsLogin}
                checkingAntigravityCliLogin={checkingAntigravityCliLogin}
                antigravityCliStatus={antigravityCliStatus}
                onAntigravityInstalled={() => {
                  setAntigravityCliStatus((current) => ({
                    ...(current || { loggedIn: false }),
                    installed: true,
                  }));
                  setAntigravityCliLoginRequired(true);
                  refreshAntigravityCliLoginStatus();
                  refreshAgentModels('antigravity').catch(() => { });
                }}
                onAntigravityLoggedIn={() => {
                  setAntigravityCliLoginRequired(false);
                  setChat((c) => ({ ...c, error: null }));
                  refreshAntigravityCliLoginStatus();
                  refreshAgentModels('antigravity').catch(() => { });
                  setAccountRefreshSignal((n) => n + 1);
                }}
                onCloseAntigravityInternalBrowser={closeInternalBrowser}
                onRefreshAntigravityStatus={refreshAntigravityCliLoginStatus}
                grokCliMissing={grokCliMissing}
                grokCliNeedsLogin={grokCliNeedsLogin}
                checkingGrokCliLogin={checkingGrokCliLogin}
                grokCliStatus={grokCliStatus}
                onGrokInstalled={() => {
                  setGrokCliStatus((current) => ({ ...(current || { loggedIn: false }), installed: true }));
                  setGrokCliLoginRequired(true);
                  refreshGrokCliLoginStatus();
                  refreshAgentModels('grok').catch(() => { });
                }}
                onGrokLoggedIn={() => {
                  setGrokCliLoginRequired(false);
                  setChat((c) => ({ ...c, error: null }));
                  refreshGrokCliLoginStatus();
                  refreshAgentModels('grok').catch(() => { });
                  setAccountRefreshSignal((n) => n + 1);
                }}
                onRefreshGrokStatus={refreshGrokCliLoginStatus}
                kimiCliMissing={kimiCliMissing}
                kimiCliNeedsLogin={kimiCliNeedsLogin}
                checkingKimiCliLogin={checkingKimiCliLogin}
                kimiCliStatus={kimiCliStatus}
                onKimiInstalled={() => {
                  setKimiCliStatus((current) => ({ ...(current || { loggedIn: false }), installed: true }));
                  setKimiCliLoginRequired(true);
                  refreshKimiCliLoginStatus();
                  refreshAgentModels('kimi').catch(() => { });
                }}
                onKimiLoggedIn={() => {
                  setKimiCliLoginRequired(false);
                  setChat((c) => ({ ...c, error: null }));
                  refreshKimiCliLoginStatus();
                  refreshAgentModels('kimi').catch(() => { });
                  setAccountRefreshSignal((n) => n + 1);
                }}
                onRefreshKimiStatus={refreshKimiCliLoginStatus}
                localLlmSendBlocked={localLlmSendBlocked}
                localLlmStatus={localLlmStatus}
                checkingLocalLlm={checkingLocalLlm}
                localSetupBaseUrl={localSetupBaseUrl}
                localSetupApiKey={localSetupApiKey}
                localSetupSaving={localSetupSaving}
                localSetupError={localSetupError}
                startingLocalRuntimeId={startingLocalRuntimeId}
                installPollingLocalRuntimeId={installPollingLocalRuntimeId}
                installingModel={installingLocalModel}
                onBaseUrlChange={setLocalSetupBaseUrl}
                onApiKeyChange={setLocalSetupApiKey}
                onSave={saveLocalLlmConfig}
                onRefresh={refreshLocalLlmStatus}
                onUseRuntime={useDiscoveredLocalRuntime}
                onStartRuntime={startDiscoveredLocalRuntime}
                onInstallRuntime={installDiscoveredLocalRuntime}
                onInstallModel={installLocalRuntimeModel}
              />
            ) : undefined}
            emptyText={draftSendEnabled ? '' : undefined}
            welcome={draftSendEnabled}
            welcomeContent={draftSendEnabled && chat.draftImportSummary ? <ImportedConversationDraftSummaryCard summary={chat.draftImportSummary} /> : undefined}
            pendingApproval={pendingApproval}
            onApprovalDecision={decideApproval}
            voiceApproval={voiceApproval}
            onVoiceApprovalDecision={(id, decision) => {
              if (voiceApproval?.id === id) return decideApproval(decision);
              return false;
            }}
            permissionMode={permissionMode}
            onPermissionModeChange={setPermissionModeSetting}
            permissionModeDisabled={savingPermissionMode || responding}
            onCwdChange={draftSendEnabled && draftCwdEditable && isAgentCliSource(chat.source) ? setDraftCwd : undefined}
            browserContext={!browserWebConversationOpen && browserContext ? { ...browserContext, onClear: clearBrowserContext } : null}
            computerMacroContext={!browserWebConversationOpen && computerMacroContext ? { ...computerMacroContext, onClear: clearComputerMacroContext } : null}
            focusKey={draftSendEnabled || browserWebConversationOpen ? activeKey : null}
            composerInitialText={draftSendEnabled ? chat.composerInitialText : undefined}
            composerInitialFiles={draftSendEnabled ? chat.composerInitialFiles : undefined}
            contextUsage={contextUsage}
            gitReviewAvailable={!!activeReviewUrl}
            reviewPanel={
              reviewOpen && chatReviewSummary ? (
                <ChatChangeReviewPanel
                  key={reviewFocus?.token}
                  summary={chatReviewSummary}
                  initialFile={reviewFocus?.filePath}
                  onOpenGit={activeReviewUrl ? () => {
                    setChatReviewSummary(null);
                    setReviewFocus(null);
                    setReviewOpen(true);
                  } : undefined}
                />
              ) : reviewOpen && activeReviewUrl ? (
                <ChangeReviewPanel
                  reviewUrl={activeReviewUrl}
                  turnBaseline={activeTurnBaseline}
                  refreshToken={reviewRefreshToken}
                  focusBaselineId={reviewFocus?.baselineId}
                  focusFile={reviewFocus?.filePath}
                  focusToken={reviewFocus?.token}
                />
              ) : undefined
            }
            onReviewChanges={reviewChangeSummary}
            onUndoChanges={undoChangeSummary}
            composerActions={
              showAgentComposerControls ? (
                <>
                  <AgentControls
                    provider={provider}
                    disabled={responding || activeAgentConfigSaving}
                    models={activeAgentOptions}
                    model={activeAgentModel}
                    reasoning={activeAgentReasoning}
                    fastMode={activeAgentFastMode}
                    saveState={activeAgentConfigSave}
                    localStatus={localLlmStatus}
                    onModelChange={updateAgentModel}
                    onReasoningChange={updateAgentReasoning}
                    onFastModeChange={updateAgentFastMode}
                    onUseLocalRuntime={useDiscoveredLocalRuntime}
                    onOpenLocalSettings={() => setLocalLlmSettingsOpen(true)}
                  />
                  {isAgentCliSource(chat.source) && (sessionNav || draftSendEnabled) && (
                    <>
                      <ComposerMenuGroup section="workflow">
                      {!museSubscriptionControls && ponytailSupportedForProvider(provider) && (
                        <PonytailModeControl
                          mode={ponytailMode}
                          disabled={savingPonytailMode || responding}
                          onChange={setPonytailModeSetting}
                        />
                      )}
                      {(!activeKey || activeKey.startsWith('draft:') || sessionAuxiliaryReady) && <ResponseStyleControl
                        provider={provider}
                        session={activeLocalIds}
                        appliesNextTurn={responding}
                        refreshKey={`${activeKey ?? 'no-conversation'}:${JSON.stringify(installedProducts)}:${chat.messages?.length ?? 0}:${chat.loading ? 'loading' : 'idle'}`}
                        draftOverride={draftResponseStyleOverride === 'normal' ? 'normal' : 'inherit'}
                        onDraftOverrideChange={(next) => {
                          draftResponseStyleOverrideRef.current = next;
                          setDraftResponseStyleOverride(next);
                        }}
                      />}
                      </ComposerMenuGroup>
                      <ComposerMenuGroup section="tools">
                      <ComputerControlToggle
                        enabled={computerControlEnabled}
                        saving={savingComputerControl}
                        disabled={savingComputerControl || responding}
                        onChange={setComputerControlSetting}
                      />
                      <ComputerBackendPicker
                        provider={activeSessionProvider}
                        backend={computerBackend}
                        disabled={savingComputerControl || responding}
                        onChange={(next) => {
                          const draftId = draftSendEnabled && activeKey?.startsWith('draft:') ? voiceDraftIdRef.current : null;
                          const url = draftId
                            ? `/api/session/draft/${encodeURIComponent(draftId)}?provider=${chat.source}`
                            : activeLocalIds ? sessionNav?.sendUrl : null;
                          changeComputerBackend(next, url && activeSessionProvider ? { provider: activeSessionProvider, url } : null);
                        }}
                      />
                      {!museSubscriptionControls && pointerContextSupported() && <PointerContextToggle
                        enabled={pointerContextOn}
                        disabled={pointerContextSetting.saving || !sessionNav?.sendUrl}
                        onChange={(next) => void pointerContextSetting.setEnabled(next)}
                      />}
                      {!museSubscriptionControls && <ObsidianToggle
                        enabled={obsidianEnabled}
                        disabled={savingObsidian || responding}
                        onChange={setObsidianSetting}
                      />}
                      {!museSubscriptionControls && capforgeAvailable && <CapForgeToggle
                        enabled={capforgeEnabled}
                        disabled={savingCapforge || responding}
                        onChange={setCapforgeSetting}
                      />}
                      {!museSubscriptionControls
                        && installedProducts[REA_APP_ID] === true
                        && activeSessionProvider
                        && reaSupportedForProvider(activeSessionProvider)
                        && <ReaToggle
                          enabled={reaEnabled}
                          disabled={savingRea || responding}
                          onChange={setReaSetting}
                        />}
                      {!museSubscriptionControls && installedProducts[CHROME_DEVTOOLS_MCP_PRODUCT_ID] === true && (
                        <ChromeDevToolsTargetControl
                          target={chromeDevToolsTarget}
                          disabled={savingChromeDevToolsTarget || responding}
                          onChange={setChromeDevToolsTargetSetting}
                        />
                      )}
                      {!museSubscriptionControls && <ActionMacroButton
                        attachedName={computerMacroContext?.name ?? null}
                        onAttachRecording={attachComputerMacroContext}
                        onClearAttached={clearComputerMacroContext}
                        onEnableComputerControl={() => {
                          if (!computerControlEnabledRef.current) void setComputerControlSetting(true);
                        }}
                      />}
                      </ComposerMenuGroup>
                    </>
                  )}
                </>
              ) : undefined
            }
            headerLeadingActions={
              !sidebarOpen ? (
                <button
                  type="button"
                  className="browser-quick-btn"
                  onClick={() => setSidebarOpen(true)}
                  aria-label={t_sidebar('showProjectSidebar')}
                  title={t_sidebar('showProjectSidebar')}
                >
                  <PanelLeftOpen className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
                </button>
              ) : undefined
            }
            headerStatusActions={
              <>
                {tab === 'local' && activeLocalIds && (
                  <AppProgramIndicator slug={activeLocalIds.slug} sessionId={activeLocalIds.sessionId} />
                )}
                {activeLocalIds && (activeSessionProvider === 'claude' || activeSessionProvider === 'codex') ? (
                  <ConversationReplyControl provider={activeSessionProvider} sessionId={activeLocalIds.sessionId} />
                ) : null}
                {showAgentComposerControls && activeKey && (
                  <GoalLoopControls goal={goalByKey[activeKey] || null} />
                )}
              </>
            }
            headerActions={
              <>
                {chat.forkLineage ? <ForkLineageButton lineage={chat.forkLineage} onOpenParent={openForkParent} /> : null}
                {chat.forkLineage && activeSessionProvider && activeLocalIds ? (
                  <MergeIntoParentButton lineage={chat.forkLineage} childProvider={activeSessionProvider} onMerged={openForkParent} />
                ) : null}
                {activeWebConversation && (
                  <ContinueInCliButton
                    source={activeWebConversation.source}
                    conversationId={activeWebConversation.conversationId}
                    disabled={chat.loading || responding}
                    operation={activeConversationImport}
                    onSetOpen={setConversationImportOpen}
                    onSetProvider={setConversationImportProvider}
                    onChooseFolder={chooseConversationImportTargetDirectory}
                    onRunImport={runConversationImport}
                    onOpenDraft={openImportedConversationResult}
                  />
                )}
                {activeReviewUrl && (
                  <button
                    type="button"
                    className={`browser-quick-btn changes-quick-btn${reviewOpen ? ' active' : ''}`}
                    onClick={() => {
                      if (chatReviewSummary) {
                        setChatReviewSummary(null);
                        setReviewFocus(null);
                        setReviewOpen(true);
                      } else {
                        setReviewOpen((open) => !open);
                      }
                    }}
                    aria-pressed={reviewOpen}
                    aria-label={t_header('toggleChanges')}
                    title={t_header('changes')}
                    data-git-review-contract={GIT_REVIEW_AVAILABILITY_CONTRACT}
                  >
                    <GitCompare className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
                  </button>
                )}
                {installedProducts[CORTEX_BUILDER_PRODUCT_ID] === true
                  && chat.source === 'local'
                  && isCortexBuilderWorkspacePath(chat.cwd) && (
                  <button
                    type="button"
                    className={`browser-quick-btn${builderOpen ? ' active' : ''}`}
                    onClick={() => {
                      if (builderOpen) setBuilderOpen(false);
                      else void openBuilderWithPass();
                    }}
                    aria-pressed={builderOpen}
                    aria-label={t_header('toggleCortexBuilder')}
                    title={t_header('cortexBuilder')}
                  >
                    <Hammer className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={`browser-quick-btn terminal-quick-btn${terminalOpen ? ' active' : ''}`}
                  onClick={revealTerminal}
                  aria-label={t_header('terminal')}
                  title={t_header('terminal')}
                >
                  <SquareTerminal className="quick-icon" size={18} strokeWidth={2.2} aria-hidden="true" />
                </button>
                {tab === 'local' && isAgentCliSource(chat.source) && viewHydrated
                  && (window.claudeSessions?.iosSimulator || window.claudeSessions?.androidEmulator) ? (
                  <button
                    type="button"
                    className={`browser-quick-btn${simulatorOpen ? ' active' : ''}`}
                    onClick={revealMobileEmulator}
                    aria-label={t_header('mobileEmulator')}
                    title={t_header('mobileEmulator')}
                  >
                    <Smartphone className="quick-icon" size={17} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`browser-quick-btn${browserOpen ? ' active' : ''}${browserContext?.count ? ' has-context' : ''}`}
                  onClick={revealBrowser}
                  aria-label={browserContext?.count
                    ? ui('browserSelectionAria', { value: browserContext.count })
                    : ui('browser')}
                  title={browserContext?.count
                    ? ui('browserSelectionTitle', { value: browserContext.count })
                    : ui('browser')}
                >
                  <AppWindow className="quick-icon" size={17} strokeWidth={2.2} aria-hidden="true" />
                  {browserContext?.count ? <span className="browser-quick-count" aria-hidden="true" /> : null}
                </button>
              </>
            }
            headerMoreActions={
              <>
                <SessionSideChatHeaderButton shortcut={sideChatShortcut} ownerKey={sessionWorkbenchOwner} />
                {tab === 'local' && activeLocalIds && activeSessionProvider && isAgentCliSource(chat.source) && viewHydrated && window.claudeSessions?.chatPopup?.open ? (
                  <button
                    type="button"
                    className="browser-quick-btn"
                    onClick={() => openChatPopup({ provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId })}
                    aria-label={ui('openChatInPopup')}
                    title={ui('openChatInPopup')}
                  >
                    <AppWindow className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
                  </button>
                ) : null}
                {activeKnowledgeGraphSyncTarget && (
                  <KnowledgeGraphSyncButton target={activeKnowledgeGraphSyncTarget} />
                )}
                <button
                  type="button"
                  className={`browser-quick-btn${usageOpen ? ' active' : ''}`}
                  onClick={() => setUsageOpen((open) => !open)}
                  aria-pressed={usageOpen}
                  aria-label={t_header('toggleUsage')}
                  title={t_header('usage')}
                >
                  <Flame className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
                </button>
              </>
            }
            feedbackTarget={
              activeLocalIds && activeSessionProvider
                ? { provider: activeSessionProvider, slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId }
                : undefined
            }
            remoteControlTarget={
              supportsSessionRemoteControl(activeSessionProvider) && activeLocalIds
                ? { slug: activeLocalIds.slug, sessionId: activeLocalIds.sessionId, title: displayedChatTitle }
                : undefined
            }
            nativeAutomationTarget={
              providerSupports(activeSessionProvider, 'conversationalAutomation') && activeLocalIds && nativeAutomationsAvailable
                ? {
                  provider: activeSessionProvider,
                  slug: activeLocalIds.slug,
                  sessionId: activeLocalIds.sessionId,
                  title: displayedChatTitle,
                }
                : undefined
            }
            onStartNativeAutomationSetup={
              nativeAutomationsAvailable
                && providerSupports(activeSessionProvider, 'conversationalAutomation')
                && !activeLocalIds
                && draftSendEnabled
                ? startNativeAutomationSetup
                : undefined
            }
          />
      </WorkspaceSplitPane>
      </div>
      <VoiceModelGateHost />
    </>
  );
}

function reasoningLabel(level: ReasoningLevel): string {
  if (level === 'xhigh') return 'X High';
  return level.charAt(0).toUpperCase() + level.slice(1);
}

function activeLocalSessionFromKey(activeKey: string | null): ActiveLocalSession | null {
  if (!activeKey) return null;
  const parts = activeKey.split(':');
  const activeProvider = parts[0];
  if (!isProvider(activeProvider) || parts[1] !== 'local') return null;
  const sessionId = parts.at(-1);
  return sessionId ? { provider: activeProvider, sessionId } : null;
}








// Live, auto-scrolling installer log. Sticks to the bottom as new lines arrive.
// ── New session (shared composer) ──────────────────────────

// Starts a fresh CLI session. The working directory is picked from the
// composer once the draft is open, rather than up front here.
// ── Local CLI panel ────────────────────────────────────────

export { ProjectGroup } from './session-workspace/ProjectGroup';
export { LocalPanel } from './session-workspace/LocalPanel';
export { BuilderStatusBadge } from './cortex-builder/BuilderStatusBadge';




// ── Cowork panel ───────────────────────────────────────────


// ── ChatGPT (Codex web) popup ──────────────────────────────



// Floating bottom-left popup for the account's chatgpt.com web conversations,
// fetched with the Codex CLI's Bearer token. The composer creates a new
// conversation directly (text only); the header's expand button opens a full
// draft in the main chat view for attachments. Recent chats open in the main
// chat view. Stays mounted while the provider is codex so the list survives
// minimize/reopen; `open` only toggles visibility and fetching.

// ── Claude.ai popup ─────────────────────────────────────────

// Claude.ai's own reload cadence (see the main chat view's reload effect):
// each poll spawns a Python process, so a longer interval keeps that cost down.
// A brand-new conversation's first reply also only ever shows up this way,
// since creation returns just an id with no synchronous reply.

// Floating bottom-right popup for Claude.ai web conversations. Mirrors
// ChatGptPopup's structure: a "New chat" home view (recent chats + composer)
// and an in-popup transcript view for an open conversation. Sends to an open
// conversation stream NDJSON directly; a brand-new conversation's first reply
// arrives asynchronously and is picked up by the same background poll the
// main chat view uses. Stays mounted while the provider is claude so the list
// survives minimize/reopen; `open` only toggles visibility and fetching.
