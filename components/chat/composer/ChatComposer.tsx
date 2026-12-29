import { relayLocale } from '@/lib/voice/relay-phrases';
import { ComposerComputerNudge } from './ComposerComputerNudge';
import { promptForComputerPermissions } from '@/lib/voice/computer-permission-prompt';
import { diveVoiceComputerControl, isDiveVoiceTurn, shouldShowComputerVoiceNudge } from '@/lib/voice/computer-voice-nudge';
import type { DiveBlockReason } from '@/lib/voice/dive-plan-gate';
import { resumePausedDeskDive } from '@/components/computer-backend/resumePausedDeskDive';
import footerStyles from './composer-footer.module.css';
import { ComposerWorkingDirectory } from './ComposerWorkingDirectory';
import { useReplyComposer, type ReplyComposerApi } from '../selection-reply/useReplyComposer';
import { StagedReplyStrip } from '../selection-reply/StagedReplyStrip';
import { useComposerOpenFilesRequest } from './useComposerOpenFilesRequest';
import { useComposerSuggestion } from './useComposerSuggestion';
import { ComposerSuggestionHint } from './ComposerSuggestionHint';
import suggestionStyles from './composer-suggestion.module.css';
import { formatStagedReplies } from '@/lib/selection-reply-format';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from 'next-intl';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { isSendStoppedBeforeDelivery, isSessionBusyRejection, sessionHeldElsewhere, type SessionHeldKind } from '@/lib/codex-external-turn';
import { ComposerSendNotice } from './ComposerSendNotice';
import { isDiskFullError } from '@/lib/disk-space/enospc';
import { diskStore } from '@/components/disk-warning/disk-store';
import { isFolderAccessDeniedError } from '@/lib/folder-access/area';
import { requestFolderAccessRecheck } from '@/components/folder-access/events';
import { ComposerHeldNotice } from './ComposerHeldNotice';
import type {
  EngineKind,
  PermissionMode,
  ApprovalUiDecision,
} from '@/lib/engines/types';
import type {
  BrowserContextAttachment,
  CliProvider,
  MentionListingError,
  MentionListingWarning,
  MenuEntry,
  PendingFile,
  PermissionModeUpdateResult,
  RealtimeVoiceApproval,
  SkillEntry,
  Source,
  SteeringUiState,
  VoiceApprovalPrompt,
  LiveVoiceFailure,
} from '../types';
import {
  BUILTIN_COMMANDS,
  SLASH_COMMANDS,
  VOICE_EXECUTOR_LABELS,
  isCliComposerSource,
} from '../types';
import { applyMention, findMentionQuery, type MentionEntry } from '@/lib/composer-mentions';
import { RealtimeVoiceCapture, VOICE_CONTINUATION_GRACE_MS, type VoiceBridgeConnection } from '@/lib/voice/capture';
import {
  CodexRealtimeClient,
  type RealtimeExecutorThreadStarted,
  type RealtimeVoiceFilterState,
} from '@/lib/voice/codex-realtime-client';
import {
  addVoiceMessageBaselineCounts,
  addNonVoiceTranscriptMarker,
  emptyRealtimeVoiceUiState,
  isRealtimeVoiceRunCurrent,
  mergeRealtimeVoiceOverlay,
  preserveRealtimeVoiceForConversationChange,
  realtimeVoiceOwnedByConversation,
  removeNonVoiceTranscriptMarker,
  realtimeVoiceUiReducer,
  voiceMessageIdentityCounts,
  type RealtimeVoiceUiInput,
  type RealtimeVoiceUiState,
  type NonVoiceTranscriptMarker,
} from '@/lib/voice/realtime-ui';
import {
  isVoiceApprovalDestructive,
  parseVoiceApprovalReply,
  voiceApprovalPrompt,
  voiceApproveAllConfirmationPrompt,
} from '@/lib/voice/approval';
import { beginTurnMetrics, classifyVoiceTurn, ensureTurnMetrics, mark as markVoiceMetric, setTurnKind } from '@/lib/voice/metrics';
import { normalizeTranscript, type VoiceVocabEntry } from '@/lib/voice/vocab';
import { voicePlayback } from '@/lib/voice/tts/web-speech';
import { readAloudPlayback } from '@/lib/voice/tts/read-aloud';
import { useLocalTtsLease } from '@/components/voice-setup/useLocalTtsLease';
import {
  normalizeRealtimePersona,
  voiceFilterForRealtimePersona,
  type RealtimePersonaId,
} from '@/lib/voice/persona';
import type { PonytailMode } from '@/lib/ponytail';
import {
  DEFAULT_VOICE_FILTER_PRESET,
  DEFAULT_VOICE_MODE_PREFERENCE,
  normalizeVoiceLanguage,
  playbackProviderForVoiceCapability,
  supportsFreshRealtimeVoiceDraft,
  usesNativeRealtimeExecutor,
  type VoiceCapability,
  type VoiceInstallProgress,
  type VoiceBridgeStatus,
  type VoiceConversationState,
  type VoiceFilterPreset,
  type VoiceModePreference,
  type VoiceNarrationVerbosity,
  type VoiceTurnOptions,
} from '@/lib/voice/types';
import { ComposerToolbar } from './ComposerToolbar';
import { ComposerMenuGroup } from './ComposerMenuGroup';
import { ComposerVoiceButton } from './ComposerVoiceButton';
import { useClaudeVoiceCall } from './useClaudeVoiceCall';
import { VoiceProviderBadge } from './VoiceProviderBadge';
import { useVoiceDefaultSwitch } from './useVoiceDefaultSwitch';
import {
  VOICE_PROVIDER_LABELS,
  fetchVoiceProviderChoice,
  voiceProviderOrder,
  type VoiceCallProvider,
} from '@/lib/voice/claude-native/provider';
import { ComposerVoiceSessionControls } from './ComposerVoiceSessionControls';
import { ComposerDictationButton } from './ComposerDictationButton';
import { ComposerProjectControls } from './ComposerProjectControls';
import { useComposerResizableHeight } from './useComposerResizableHeight';
import { composerDraftKey, useAppStore } from '@/lib/stores/app-store';
import { ComposerAttachments } from './ComposerAttachments';
import ComposerSubmitActions from './ComposerSubmitActions';
import { JarvisVoiceStage } from '../composites/JarvisVoiceStage';
import { openJarvisLiveFromVoice } from '@/lib/voice/jarvis-live/handoff';
import { runClaudeVoiceCommand } from './claudeVoiceCommands';
import { answerDive } from '@/lib/voice/dive-menu';
import { useJarvisVoiceResume, useYieldToJarvisLive } from './useJarvisVoiceResume';
import { isComputerBackend, type ComputerBackend } from '@/lib/computer-backend';
import { useVoiceComputerMode } from './useVoiceComputerMode';
import { VoiceSetupDialog } from '@/components/voice-setup/VoiceSetupDialog';
import { useLocalVoiceInstall } from '@/components/voice-setup/useLocalVoiceInstall';
import { useVoiceModelGateTrigger } from '@/components/voice-model-gate/useVoiceModelGateTrigger';
import { JARVIS_ORB_RENDER_SIZE, JARVIS_ORB_INLINE_SIZE } from '../primitives/JarvisVoiceOrb';
import { PermissionModePicker } from '../composites/ApprovalBanner';
import { useLiveVoiceRequest, type LiveVoiceRequest } from './useLiveVoiceRequest';
import VoiceDictationBar from './VoiceDictationBar';
import { useVoiceDictation, type DictationFinish } from './useVoiceDictation';
import { recordPointerMark, usePointerContextActive } from '@/lib/pointer-context/client';
import { PointerMarkNotice } from '@/components/pointer-context/PointerMarkNotice';
import {
  Blocks,
  Folder,
  FolderOpen,
  FileText,
  LoaderCircle,
  Paperclip,
  Plug,
  ShieldAlert,
  X,
} from 'lucide-react';

export function cwdBasename(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  const segment = trimmed.split(/[/\\]/).pop();
  return segment || trimmed;
}

export function matchRank(name: string, query: string): number {
  return name.toLowerCase().startsWith(query) ? 0 : 1;
}

export function highlightMatch(name: string, query: string): ReactNode {
  if (!query) return name;
  const idx = name.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return name;
  return (
    <>
      {name.slice(0, idx)}
      <strong>{name.slice(idx, idx + query.length)}</strong>
      {name.slice(idx + query.length)}
    </>
  );
}

export function failureFromVoiceStatus(status: VoiceBridgeStatus): LiveVoiceFailure {
  return {
    message: status.error || 'Local speech recognition is unavailable for continuous voice.',
    ...(status.code ? { code: status.code } : {}),
    ...(status.code === 'model_missing'
      || status.code === 'mlx_not_installed'
      || status.code === 'whisper_not_installed'
      || status.code === 'install_failed'
      ? { installCommand: status.installCommand, canAutoInstall: true }
      : status.code === 'python_missing'
        ? { installCommand: status.installCommand, canAutoInstall: false }
        : {}),
  };
}

export function liveVoiceInstallLabel(progress: VoiceInstallProgress): string {
  switch (progress.stage) {
    case 'preparing_runtime':
      return 'Preparing the local speech runtime…';
    case 'runtime_download':
      return 'Downloading the prebuilt speech runtime…';
    case 'runtime_extract':
      return 'Checking and unpacking the speech runtime…';
    case 'runtime_ready':
      return 'Speech runtime ready.';
    case 'package':
      return 'Installing the speech engine…';
    case 'package_repair':
      return 'Repairing the speech engine…';
    case 'model':
      return `Downloading ${progress.model || 'the speech model'}…`;
    case 'verifying':
      return 'Checking the speech model…';
    case 'fallback':
      return 'Trying the compatible Whisper engine…';
    case 'complete':
      return 'Speech model ready.';
  }
}

export function liveVoiceInstallStagePercent(stage: VoiceInstallProgress['stage']): number {
  switch (stage) {
    case 'preparing_runtime': return 8;
    case 'runtime_download': return 8;
    case 'runtime_extract': return 54;
    case 'runtime_ready': return 62;
    case 'package': return 32;
    case 'package_repair': return 42;
    case 'fallback': return 48;
    case 'model': return 74;
    case 'verifying': return 92;
    case 'complete': return 100;
  }
}

export function liveVoiceInstallStep(stage: VoiceInstallProgress['stage']): number {
  if (stage === 'complete' || stage === 'verifying') return 4;
  if (stage === 'model') return 3;
  if (stage === 'runtime_extract' || stage === 'runtime_ready' || stage === 'package'
    || stage === 'package_repair' || stage === 'fallback') return 2;
  return 1;
}

const COMPOSER_MORPH_MS = 320;

export function ChatInput({
  onSend,
  onSendStart,
  onReplyComposerChange,
  submitMode = 'send',
  steeringState = 'idle',
  steeringError,
  onStop,
  stopDisabled,
  disabled,
  disabledNotice,
  attachmentsDisabled,
  directAttachmentPicker,
  permissionMode,
  onPermissionModeChange,
  permissionModeDisabled,
  ponytailMode,
  nativePermissionPicker,
  cwd,
  onCwdChange,
  composerActions,
  composerProjectActions,
  composerFooter,
  composerNotice,
  slashCommandsEnabled,
  browserContext,
  computerMacroContext,
  conversationKey,
  conversationAdoptionKey,
  textCommand,
  onTextCommandConsumed,
  onForkChat,
  focusKey,
  initialText,
  initialFiles,
  provider,
  skills,
  onRefreshSkills,
  onOpenMcp,
  onOpenPlugin,
  liveVoiceEnabled = false,
  liveVoiceNarration = 'normal',
  voiceMode,
  voiceCwd,
  voiceName,
  voiceProvider,
  voiceSlug,
  voiceFilter = DEFAULT_VOICE_FILTER_PRESET,
  voicePersona,
  liveVoiceRequest,
  voiceDraftIdRef,
  voiceComputerSaving,
  voiceComputerControl = false,
  voiceComputerBackend,
  onEnableComputerControlForVoice,
  diveBlockedReason = null,
  diveAccessBusy = false,
  onRequestDiveAccess,
  voiceObsidian = false,
  voiceCapforge = false,
  voiceCortexBuilder = false,
  surface = 'workspace',
  voiceSessionId,
  voiceApproval,
  onVoiceApprovalDecision,
  onRealtimeVoiceTurnCompleted,
  onRealtimeVoiceCallStopped,
  onRealtimeVoiceApproval,
  onRealtimeVoiceThreadStarted,
  onRealtimeBrowserOpened,
  onRealtimeVoiceUiInput,
}: {
  onSend: (text: string, files?: File[], options?: VoiceTurnOptions) => Promise<void>;
  onSendStart?: () => void;
  onReplyComposerChange?: (api: ReplyComposerApi | null) => void;
  submitMode?: 'send' | 'steer';
  steeringState?: SteeringUiState;
  steeringError?: string | null;
  // Present only while a turn is streaming; clicking it stops generation.
  onStop?: () => void;
  stopDisabled?: boolean;
  disabled?: boolean;
  /** Why the composer is disabled, shown in place of the placeholder so the
   *  reason is visible before someone types a message that cannot be sent. */
  disabledNotice?: string;
  attachmentsDisabled?: boolean;
  directAttachmentPicker?: boolean;
  permissionMode?: PermissionMode;
  onPermissionModeChange?: (mode: PermissionMode, options?: { resetPermissions?: boolean }) => void | PermissionModeUpdateResult | Promise<void | PermissionModeUpdateResult>;
  permissionModeDisabled?: boolean;
  ponytailMode?: PonytailMode;
  nativePermissionPicker?: boolean;
  // Working-directory picker shown beside the permission picker for a fresh
  // draft session that has no forced directory.
  cwd?: string;
  onCwdChange?: (value: string) => void;
  composerActions?: ReactNode;
  composerProjectActions?: ReactNode;
  composerFooter?: ReactNode;
  composerNotice?: ReactNode;
  slashCommandsEnabled?: boolean;
  browserContext?: BrowserContextAttachment | null;
  computerMacroContext?: BrowserContextAttachment | null;
  conversationKey?: string | null;
  // The canonical key an in-place conversation adoption is moving to. See
  // `composerAdoptionKey` in the chat types.
  conversationAdoptionKey?: string | null;
  textCommand?: { token: number; text: string; notice?: string; held?: SessionHeldKind };
  /** Forks this chat to continue here while another app holds it. */
  onForkChat?: () => void;
  onTextCommandConsumed?: (token: number) => void;
  focusKey?: string | null;
  initialText?: string;
  // Attachments seeded into a freshly opened draft (e.g. a continued
  // conversation's transcript). Applied only when the conversation changes.
  initialFiles?: readonly File[];
  provider?: CliProvider;
  skills?: SkillEntry[];
  onRefreshSkills?: () => void;
  onOpenMcp?: () => void;
  onOpenPlugin?: () => void;
  // Only local agent sessions share the server-side voice safety contract.
  // Browser-web conversations retain their existing one-shot dictation flow.
  liveVoiceEnabled?: boolean;
  liveVoiceNarration?: VoiceNarrationVerbosity;
  voiceMode?: VoiceModePreference;
  voiceCwd?: string;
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
  surface?: 'workspace' | 'chat-hud';
  voiceSessionId?: string | null;
  voiceApproval?: VoiceApprovalPrompt | null;
  onVoiceApprovalDecision?: (id: string, decision: Extract<ApprovalUiDecision, 'allow' | 'deny' | 'approve_all'>) => void | boolean | Promise<void | boolean>;
  onRealtimeVoiceTurnCompleted?: () => void;
  onRealtimeVoiceCallStopped?: () => void;
  onRealtimeVoiceApproval?: (approval: RealtimeVoiceApproval | null) => void;
  onRealtimeVoiceThreadStarted?: (thread: RealtimeExecutorThreadStarted) => void | Promise<boolean>;
  onRealtimeBrowserOpened?: () => void;
  onRealtimeVoiceUiInput?: (input: RealtimeVoiceUiInput) => void;
}) {
  const command = useTranslations('chatCommands');
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const tSelection = useTranslations('chatSelection');
  const tDisk = useTranslations('diskWarning');
  const tFolderAccess = useTranslations('folderAccess');
  const [text, setText] = useState('');
  // The ordinary send promise stays pending for the full provider response.
  // Track which composer mode owns that promise so it cannot block a later
  // steer submission (and cannot clear a newer steer when it eventually ends).
  const [submission, setSubmission] = useState<{ id: string; mode: 'send' | 'steer' } | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const pointerContextActive = usePointerContextActive();
  const [pointerMarked, setPointerMarked] = useState(false);
  const pointerMarkTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (pointerMarkTimerRef.current !== null) window.clearTimeout(pointerMarkTimerRef.current);
  }, []);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [busyNotice, setBusyNotice] = useState<string | null>(null);
  const [heldNotice, setHeldNotice] = useState<SessionHeldKind | null>(null);
  const tDictation = useTranslations('voiceDictation');
  const tMore = useTranslations('composerMore');
  const dictation = useVoiceDictation({
    onTranscript: (transcript, mode) => applyDictation(transcript, mode),
    noSpeechMessage: tDictation('noSpeech'),
  });
  const { state: voiceState, error: voiceError, setError: setVoiceError } = dictation;
  const [liveVoiceState, setLiveVoiceState] = useState<VoiceConversationState>('idle');
  const [liveVoicePartial, setLiveVoicePartial] = useState('');
  const [liveVoiceCapability, setLiveVoiceCapability] = useState<VoiceCapability | null>(null);
  const [liveVoiceError, setLiveVoiceError] = useState<LiveVoiceFailure | null>(null);
  const [liveVoiceFallbackNotice, setLiveVoiceFallbackNotice] = useState<string | null>(null);
  const [liveVoiceFilterState, setLiveVoiceFilterState] = useState<RealtimeVoiceFilterState>('off');
  const [liveVoiceInputMuted, setLiveVoiceInputMuted] = useState(false);
  const [liveVoiceOutputMuted, setLiveVoiceOutputMuted] = useState(false);
  const [liveVoiceCallPersona, setLiveVoiceCallPersona] = useState<RealtimePersonaId | null>(null);
  const [liveVoiceCommandCopied, setLiveVoiceCommandCopied] = useState(false);
  const [liveVoiceInstalling, setLiveVoiceInstalling] = useState(false);
  const [liveVoiceInstallProgress, setLiveVoiceInstallProgress] = useState<VoiceInstallProgress | null>(null);
  const [liveVoiceInstallPercent, setLiveVoiceInstallPercent] = useState(0);
  const [liveVoiceSetupRequested, setLiveVoiceSetupRequested] = useState(false);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const [liveVoiceSupported, setLiveVoiceSupported] = useState(false);
  const readAloudOwnerRef = useRef(`chat-composer:${crypto.randomUUID()}`);
  useEffect(() => {
    readAloudPlayback.setLiveVoiceActive(
      readAloudOwnerRef.current,
      liveVoiceState !== 'idle' && liveVoiceState !== 'error',
    );
  }, [liveVoiceState]);
  useEffect(() => () => {
    readAloudPlayback.setLiveVoiceActive(readAloudOwnerRef.current, false);
  }, []);
  // True whenever the voice stage should own the composer's input area.
  const [jarvisVoiceOpen, setJarvisVoiceOpen] = useState(false);
  // Both layers stay mounted through a swap so each can animate; 'text' and
  // 'voice' are the resting states.
  const [voiceMorph, setVoiceMorph] = useState<'text' | 'to-voice' | 'voice' | 'to-text'>('text');
  const composerMorphRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const voiceLayerRef = useRef<HTMLDivElement>(null);
  // Last height the container settled at, used as the start value of a swap.
  const morphRestHeightRef = useRef<number | null>(null);
  const [slashMenuDismissed, setSlashMenuDismissed] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [caret, setCaret] = useState(0);
  const [mentionEntries, setMentionEntries] = useState<MentionEntry[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [mentionError, setMentionError] = useState<MentionListingError | null>(null);
  const [mentionWarning, setMentionWarning] = useState<MentionListingWarning | null>(null);
  const [mentionTruncated, setMentionTruncated] = useState(false);
  const [mentionLoadedKey, setMentionLoadedKey] = useState<string | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [mentionUserActivated, setMentionUserActivated] = useState(false);
  const [cwdText, setCwdText] = useState(cwd ?? '');
  const [archmapPath, setArchmapPath] = useState<string | null>(null);
  const [archmapChecking, setArchmapChecking] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const conversationKeyRef = useRef(conversationKey);
  conversationKeyRef.current = conversationKey;
  // A busy notice describes the conversation that turned the send away.
  useEffect(() => { setBusyNotice(null); setHeldNotice(null); }, [conversationKey]);
  const previousVoiceConversationKeyRef = useRef(conversationKey);
  // Previous key as the composer-reset effect last saw it, so an in-place
  // adoption can be told apart from navigation to another conversation. The
  // adoption key is read through a ref rather than an effect dependency: the
  // owner sets it in the same commit that swaps the conversation key, and an
  // extra effect run keyed on it could reset the composer before the swap.
  const composerConversationKeyRef = useRef(conversationKey);
  const composerAdoptionKeyRef = useRef(conversationAdoptionKey);
  composerAdoptionKeyRef.current = conversationAdoptionKey;
  const realtimeVoiceConversationAdoptionKeyRef = useRef<string | null>(null);
  const realtimeVoiceConversationDraftKeyRef = useRef<string | null>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useComposerOpenFilesRequest(fileInputRef, attachmentsDisabled);
  const fileDragDepthRef = useRef(0);
  const cwdDirInputRef = useRef<HTMLInputElement>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mentionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mentionRequestSeqRef = useRef(0);
  const slashCommandConsumedUntilRef = useRef(0);
  const insertRangeRef = useRef<{ start: number; end: number } | null>(null);
  const liveCaptureRef = useRef<RealtimeVoiceCapture | null>(null);
  const realtimeApprovalCaptureRef = useRef<RealtimeVoiceCapture | null>(null);
  // An approval mutes the realtime microphone so the spoken-approval capture
  // owns the input. Restoring it was tied to that capture existing, but every
  // path that mutes can end without one -- most commonly when the user just
  // clicks the card while the spoken announcement is still playing. The mic
  // then stayed muted for the rest of the call: the turn finished and was
  // spoken, and nothing the user said afterwards ever reached the transport.
  const approvalMutedRealtimeMicRef = useRef(false);
  const codexRealtimeRef = useRef<CodexRealtimeClient | null>(null);
  const codexRealtimeCreateAbortRef = useRef<AbortController | null>(null);
  const voiceProviderChoiceRef = useRef<VoiceCallProvider>('codex');
  const [activeVoiceProvider, setActiveVoiceProvider] = useState<VoiceCallProvider | null>(null);
  // Set for one start when the other provider already failed to connect.
  const forcedVoiceProviderRef = useRef<VoiceCallProvider | null>(null);
  const claudeCall = useClaudeVoiceCall({
    send: (value, options) => Promise.resolve(onSendRef.current(value, undefined, options)),
    isBusy: () => !!onStopRef.current,
    stopTurn: () => onStopRef.current?.(),
    setState: (state) => {
      liveVoiceStateRef.current = state;
      setLiveVoiceState(state);
    },
    setPartial: (value) => setLiveVoicePartial(value),
    transcript: (event) => onRealtimeVoiceUiInputRef.current?.({ kind: 'normalized', event }),
    identified: (historyCallId) => onRealtimeVoiceUiInputRef.current?.({ kind: 'call_identified', historyCallId }),
    historyTarget: () => (voiceSlug?.trim() && voiceSessionId?.trim()
      ? { provider: voiceExecutor, slug: voiceSlug.trim(), sessionId: voiceSessionId.trim() }
      : null),
    command: async (command) => {
      const result = await runClaudeVoiceCommand(command, {
        target: (voiceExecutor === 'claude' || voiceExecutor === 'codex') && voiceSlug?.trim() && voiceSessionId?.trim()
          ? { provider: voiceExecutor, slug: voiceSlug.trim(), sessionId: voiceSessionId.trim() }
          : null,
        inputMuted: liveVoiceInputMutedRef.current,
        outputMuted: liveVoiceOutputMutedRef.current,
        toggleInput: toggleLiveVoiceInputMuted,
        toggleOutput: toggleLiveVoiceOutputMuted,
        endVoice: stopJarvisVoice,
        computerChanged: voiceComputerChanged,
        reloadSession: () => onRealtimeVoiceTurnCompletedRef.current?.(),
      });
      if (!result.ok) setLiveVoiceError({ message: result.summary });
      return result;
    },
    ended: (failure) => {
      void stopLiveVoice().then(() => {
        if (!failure) return;
        setLiveVoiceError({ message: failure });
        liveVoiceStateRef.current = 'error';
        setLiveVoiceState('error');
      });
    },
  });
  const liveAudioContextRef = useRef<AudioContext | null>(null);
  const liveVoiceInputMutedRef = useRef(false);
  const liveVoiceOutputMutedRef = useRef(false);
  const liveVoiceCallPersonaRef = useRef<RealtimePersonaId | null>(null);
  // Set by an external start request (onboarding); consumed by the next call.
  const liveVoicePersonaOverrideRef = useRef<RealtimePersonaId | null>(null);
  const liveVoiceOpeningRef = useRef<{ instruction: string; text: string; localText: string } | null>(null);
  const liveVoiceSurfaceOverrideRef = useRef<'sweet-onboarding' | null>(null);
  const liveVoiceCallSurfaceRef = useRef<'sweet-onboarding' | null>(null);
  const liveTurnInFlightRef = useRef(false);
  const liveTurnEpochRef = useRef(0);
  const liveVoiceEpochRef = useRef(0);
  const liveVoicePendingFinalEpochRef = useRef(0);
  const liveVoiceCapabilityRef = useRef<VoiceCapability | null>(null);
  const liveVoiceCapabilityRefreshTimerRef = useRef<number | null>(null);
  const interruptedHeardPrefixRef = useRef('');
  const voiceVocabCacheRef = useRef<{ cwd: string; at: number; entries: VoiceVocabEntry[] } | null>(null);
  // Voice capture handlers outlive the render that created them. In
  // particular, a draft's first turn replaces onSend with the existing-session
  // sender without replacing the active composer. Always submit through the
  // latest callback so the second spoken turn cannot call the retired draft
  // sender and disappear.
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const liveVoiceNarrationRef = useRef(liveVoiceNarration);
  liveVoiceNarrationRef.current = liveVoiceNarration;
  const voiceCwdRef = useRef(voiceCwd);
  voiceCwdRef.current = voiceCwd;
  // "Enable computer control" can be tapped while the call is still starting
  // (mic prompt, draft not minted), so the start must read the latest value.
  const voiceComputerControlRef = useRef(voiceComputerControl);
  voiceComputerControlRef.current = voiceComputerControl;
  const {
    computerOn: voiceComputerOn, turbo: voiceTurbo, started: voiceCallStarted, changed: voiceComputerChanged,
  } = useVoiceComputerMode(voiceComputerControl, voiceComputerBackend);
  // A draft edits the app-wide default, which applies to the next call rather
  // than retargeting one already in progress. Existing sessions remain live-
  // editable because their PATCH updates the speech model before this prop is
  // committed. Keep the filter on the same effective personality either way.
  const effectiveVoicePersona = !voiceSessionId?.trim() && liveVoiceCallPersona
    ? liveVoiceCallPersona
    : normalizeRealtimePersona(voicePersona);
  const liveVoiceBrand = effectiveVoicePersona === 'cortex'
    ? { label: ACTIVE_PRODUCT_PROFILE.marketingName, logo: '/cortex-logo.png' }
    : { label: 'J.A.R.V.I.S', logo: '/jarvis-live-voice.png' };
  const personalityVoiceFilter = voiceFilterForRealtimePersona(effectiveVoicePersona, voiceFilter);
  const voiceFilterRef = useRef(personalityVoiceFilter);
  voiceFilterRef.current = personalityVoiceFilter;
  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;
  const liveVoicePartialRef = useRef('');
  liveVoicePartialRef.current = liveVoicePartial;
  // The voice stage already captions this text; the status line repeats it only without the stage.
  const statusLinePartial = voiceMorph === 'text' ? liveVoicePartial : '';
  const voiceApprovalRef = useRef(voiceApproval);
  voiceApprovalRef.current = voiceApproval;
  const onRealtimeVoiceTurnCompletedRef = useRef(onRealtimeVoiceTurnCompleted);
  onRealtimeVoiceTurnCompletedRef.current = onRealtimeVoiceTurnCompleted;
  const onRealtimeVoiceCallStoppedRef = useRef(onRealtimeVoiceCallStopped);
  onRealtimeVoiceCallStoppedRef.current = onRealtimeVoiceCallStopped;
  const onRealtimeVoiceApprovalRef = useRef(onRealtimeVoiceApproval);
  onRealtimeVoiceApprovalRef.current = onRealtimeVoiceApproval;
  const onRealtimeVoiceThreadStartedRef = useRef(onRealtimeVoiceThreadStarted);
  onRealtimeVoiceThreadStartedRef.current = onRealtimeVoiceThreadStarted;
  const onRealtimeBrowserOpenedRef = useRef(onRealtimeBrowserOpened);
  onRealtimeBrowserOpenedRef.current = onRealtimeBrowserOpened;
  const onRealtimeVoiceUiInputRef = useRef(onRealtimeVoiceUiInput);
  onRealtimeVoiceUiInputRef.current = onRealtimeVoiceUiInput;
  const liveVoiceStateRef = useRef(liveVoiceState);
  liveVoiceStateRef.current = liveVoiceState;
  const stateBeforeSpeakingRef = useRef<VoiceConversationState>('thinking');
  const liveVoiceCopyTimerRef = useRef<number | null>(null);
  const liveVoiceReconnectTimerRef = useRef<number | null>(null);
  const liveVoiceReconnectAttemptsRef = useRef(0);
  const liveVoiceBusyRetryTimerRef = useRef<number | null>(null);
  const liveVoiceBusyRetryAttemptsRef = useRef(0);
  const liveVoiceRequestedRef = useRef(false);
  // Dive button override: force computer control for the call being started.
  const diveComputerRef = useRef(false);
  const realtimeRecoveryNoticeRef = useRef(false);
  const realtimeRecoveryLocaleRef = useRef<'en'>('en');
  const latestStartLiveVoiceRef = useRef<((reconnecting?: boolean) => Promise<void>) | null>(null);
  const localTtsLease = useLocalTtsLease();
  // Every Start/Stop transition gets a generation. Microphone and WebRTC setup
  // is asynchronous; without this, an older local MicVAD/Pocket startup can
  // finish after Settings has switched the session to Codex realtime and
  // resurrect the stale transport.
  const liveVoiceGenerationRef = useRef(0);
  const voiceExecutor = voiceProvider ?? 'codex';
  const voiceExecutorLabel = VOICE_EXECUTOR_LABELS[voiceExecutor];
  const realtimeTransportLabel = voiceExecutor === 'codex'
    ? 'Codex realtime voice'
    : `Realtime voice for ${voiceExecutorLabel}`;
  const unsupportedFreshRealtimeDraft = !supportsFreshRealtimeVoiceDraft(voiceExecutor)
    && !voiceSessionId?.trim();
  // Synchronously follows render-time navigation so callbacks from session A
  // cannot write voice state into session B before layout teardown runs.
  const liveVoiceOwnerConversationKeyRef = useRef<string | null>(null);
  const realtimeRawUserPartialChunksRef = useRef<string[]>([]);
  const realtimeNormalizedUserPartialChunksRef = useRef<string[]>([]);
  const liveVoiceRunOwnsConversation = () => {
    const owner = liveVoiceOwnerConversationKeyRef.current;
    // `owner` is normalized to `null` when set (`conversationKeyRef.current ??
    // null`, see startLiveVoice), but `conversationKey` is an optional prop —
    // a caller that never passes it (the chat HUD's ChatView usage) leaves
    // the ref at `undefined`, not `null`. Comparing the raw ref against a
    // normalized `owner` made `null !== undefined` fail this check on every
    // HUD voice attempt: `isRealtimeVoiceRunCurrent` silently returned false
    // and `startLiveVoice` returned before ever reaching `setLiveVoiceState`,
    // so the Jarvis button did nothing — no error, no network call, nothing.
    const current = conversationKeyRef.current ?? null;
    return owner === current || (
      !!owner
      && realtimeVoiceConversationAdoptionKeyRef.current === owner
      && current === realtimeVoiceConversationDraftKeyRef.current
    );
  };
  const appendRealtimeUserPartial = (transport: 'raw' | 'normalized', delta: string) => {
    const own = transport === 'raw'
      ? realtimeRawUserPartialChunksRef
      : realtimeNormalizedUserPartialChunksRef;
    const opposite = transport === 'raw'
      ? realtimeNormalizedUserPartialChunksRef
      : realtimeRawUserPartialChunksRef;
    const mirrorIndex = opposite.current.indexOf(delta);
    if (mirrorIndex >= 0) {
      opposite.current = [
        ...opposite.current.slice(0, mirrorIndex),
        ...opposite.current.slice(mirrorIndex + 1),
      ];
      return;
    }
    own.current = [...own.current, delta].slice(-2_048);
    setLiveVoicePartial((current) => `${current}${delta}`);
  };
  // A supported draft has no persisted thread until its first realtime work
  // turn. Retain the provider's canonical id once it is announced so later
  // handoffs and reconnects never fall back to the provisional renderer id.
  const localDraftIdRef = useRef<string | null>(null);
  const draftRealtimeSessionIdRef = voiceDraftIdRef ?? localDraftIdRef;
  // A live transport cannot change its backend in place. Remember the
  // preference that opened it so changing Settings cannot leave an existing
  // Pocket connection running while the UI now says Codex realtime.
  const liveVoicePreferenceRef = useRef<VoiceModePreference | null>(null);
  const jarvisVoiceDismissedRef = useRef(false);
  const transitionLocked = steeringState !== 'idle';
  const textDisabled = !!disabled || voiceState === 'transcribing';
  const submissionBusy = submission?.mode === submitMode;
  const busy = submissionBusy || textDisabled;
  const suggestionHintId = useId();
  // Predicted next message after a Claude/Codex turn (lib/prompt-suggestions.ts).
  const promptSuggestion = useComposerSuggestion({
    provider: voiceProvider,
    sessionId: voiceSessionId,
    streaming: !!onStop,
    text,
  });
  const voiceBusy = voiceState === 'requesting' || voiceState === 'transcribing';
  const voiceActive = voiceState === 'recording';
  const dictating = voiceState !== 'idle';
  const replyComposer = useReplyComposer({
    sessionKey: conversationKey ?? '', mode: submitMode,
    disabledReason: disabled ? (disabledNotice || tSelection('unavailable'))
      : transitionLocked ? tSelection('transitionLocked')
      : submissionBusy || dictating || files.length > 0 ? tSelection('composerBusy') : null,
    unavailableMessage: tSelection('composerBusy'), limitMessage: tSelection('replyLimit'),
    send: (value) => onSendRef.current(value), onSendStart,
    prefill: (value) => { setText(current => current ? `${current}\n\n${value}` : value); textareaRef.current?.focus(); },
    publish: onReplyComposerChange,
  });
  // Dictation's own Send transcribes and submits the draft plus transcript, so
  // only the submission guards apply — not the empty-text check.
  const canSubmitDictation = !submissionBusy
    && !replyComposer.busy
    && !transitionLocked
    && !disabled
    && (submitMode === 'send' || files.length === 0);
  const canSendDictation = voiceActive && canSubmitDictation;
  const canSend = !submissionBusy
    && !replyComposer.busy
    && !transitionLocked
    && !textDisabled
    && (text.trim().length > 0 || replyComposer.staged.length > 0 || (submitMode === 'send' && files.length > 0))
    && (submitMode === 'send' || files.length === 0);

  // Revoke any outstanding object URLs on unmount so previews don't leak.
  useEffect(() => {
    return () => {
      files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      if (liveVoiceCopyTimerRef.current !== null) window.clearTimeout(liveVoiceCopyTimerRef.current);
      if (liveVoiceReconnectTimerRef.current !== null) window.clearTimeout(liveVoiceReconnectTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const api = window as unknown as { claudeSessions?: { voice?: { getConnection?: unknown } } };
    setLiveVoiceSupported(typeof api.claudeSessions?.voice?.getConnection === 'function');
  }, []);

  useEffect(() => voicePlayback.subscribe((event) => {
    if (!liveVoiceRequestedRef.current || !liveVoiceRunOwnsConversation()) return;
    if (event.phase === 'start') {
      if (liveVoiceStateRef.current !== 'speaking') {
        stateBeforeSpeakingRef.current = liveVoiceStateRef.current;
      }
      liveVoiceStateRef.current = 'speaking';
      setLiveVoiceState('speaking');
      return;
    }
    if (liveVoiceStateRef.current !== 'speaking') return;
    const previous = stateBeforeSpeakingRef.current;
    const restored = previous === 'idle' || previous === 'error' ? 'thinking' : previous;
    liveVoiceStateRef.current = restored;
    setLiveVoiceState(restored);
  }), []);

  // The realtime output graph supports a click-free raw/metallic bypass, so a
  // personality change takes effect on the active call without reconnecting.
  useEffect(() => {
    codexRealtimeRef.current?.setVoiceFilter(personalityVoiceFilter);
    voicePlayback.setVoiceFilter(personalityVoiceFilter);
  }, [personalityVoiceFilter]);

  useEffect(() => {
    if (!voiceSessionId?.trim() || !liveVoiceRequestedRef.current) return;
    const persona = normalizeRealtimePersona(voicePersona);
    liveVoiceCallPersonaRef.current = persona;
    setLiveVoiceCallPersona(persona);
  }, [voicePersona, voiceSessionId]);

  useEffect(() => {
    if (!liveVoiceEnabled || !liveVoiceSupported) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (voiceProvider) params.set('engine', voiceProvider);
    if (voiceSlug) params.set('slug', voiceSlug);
    if (voiceSessionId) params.set('sessionId', voiceSessionId);
    const cwdForVoice = (voiceCwd || '').trim();
    if (cwdForVoice) params.set('cwd', cwdForVoice);
    const suffix = params.size ? `?${params}` : '';
    // Preflight the preferred voice transport before the user opens Live
    // voice. The local Pocket result remains useful only if Codex Realtime
    // cannot open or if the user explicitly selects local voice; retaining it
    // then lets one recovery surface expose both independent installers.
    void fetch(`/api/voice/capability${suffix}`, {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => response.ok ? response.json() as Promise<VoiceCapability> : null)
      .then((capability) => {
        if (
          controller.signal.aborted
          || !capability
          || liveVoiceRequestedRef.current
          || codexRealtimeRef.current
        ) return;
        liveVoiceCapabilityRef.current = capability;
        setLiveVoiceCapability(capability);
      })
      .catch(() => { });
    return () => controller.abort();
  }, [liveVoiceEnabled, liveVoiceSupported, voiceCwd, voiceProvider, voiceSessionId, voiceSlug]);

  useEffect(() => {
    if (liveVoiceState === 'idle') {
      setJarvisVoiceOpen(false);
      return;
    }
    if (liveVoiceState === 'armed' && !jarvisVoiceDismissedRef.current) {
      setJarvisVoiceOpen(true);
    }
  }, [liveVoiceState]);

  // Drive the composer's text↔voice morph. The intermediate states exist so the
  // outgoing layer is still painted while it animates out; they settle on their
  // own after the CSS duration.
  useEffect(() => {
    setVoiceMorph((current) => {
      if (jarvisVoiceOpen) return current === 'voice' ? 'voice' : 'to-voice';
      return current === 'text' ? 'text' : 'to-text';
    });
  }, [jarvisVoiceOpen]);

  useEffect(() => {
    if (voiceMorph !== 'to-voice' && voiceMorph !== 'to-text') return;
    const settled = voiceMorph === 'to-voice' ? 'voice' : 'text';
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const id = window.setTimeout(
      () => setVoiceMorph(settled),
      reducedMotion ? 0 : COMPOSER_MORPH_MS,
    );
    return () => window.clearTimeout(id);
  }, [voiceMorph]);

  // Returning to the text box should hand the caret back, the same as any other
  // way of focusing the composer.
  useEffect(() => {
    if (voiceMorph === 'text' && jarvisVoiceDismissedRef.current) textareaRef.current?.focus();
  }, [voiceMorph]);

  // `height: auto` cannot be transitioned, so the swap is animated explicitly:
  // pin the outgoing height, commit it, then set the incoming height and let the
  // CSS transition run. At rest the inline height is cleared so the container
  // sizes itself and the textarea keeps growing freely as the user types.
  useLayoutEffect(() => {
    const container = composerMorphRef.current;
    if (!container) return;
    if (voiceMorph === 'text' || voiceMorph === 'voice') {
      container.style.height = '';
      morphRestHeightRef.current = container.offsetHeight;
      return;
    }
    const incoming = voiceMorph === 'to-voice' ? voiceLayerRef.current : textLayerRef.current;
    const from = morphRestHeightRef.current;
    if (!incoming || from === null) return;
    // Hold the outgoing height before measuring. Measuring first lays the composer
    // out at the incoming height for one pass, which grows the transcript, pulls
    // its scroll position up and makes it stop following the latest message.
    container.style.height = `${from}px`;
    incoming.style.alignSelf = 'start';
    const to = incoming.offsetHeight;
    incoming.style.alignSelf = '';
    if (from === to) return;
    // Reading layout forces the start value to be committed; without it the
    // browser coalesces both assignments and skips the transition entirely.
    void container.offsetHeight;
    container.style.height = `${to}px`;
    // `text` is a dependency so the recorded resting height stays current while
    // the user types and the textarea auto-grows.
  }, [voiceMorph, text]);

  useEffect(() => {
    return () => {
      liveVoiceRequestedRef.current = false;
      liveVoiceGenerationRef.current += 1;
      if (liveVoiceReconnectTimerRef.current !== null) window.clearTimeout(liveVoiceReconnectTimerRef.current);
      const capture = liveCaptureRef.current;
      liveCaptureRef.current = null;
      void capture?.destroy();
      const realtimeCreateAbort = codexRealtimeCreateAbortRef.current;
      codexRealtimeCreateAbortRef.current = null;
      realtimeCreateAbort?.abort();
      const realtime = codexRealtimeRef.current;
      codexRealtimeRef.current = null;
      void realtime?.destroy({ keepExecutorTurn: true });
      claudeCall.stop();
      onRealtimeVoiceApprovalRef.current?.(null);
      const audioContext = liveAudioContextRef.current;
      liveAudioContextRef.current = null;
      void audioContext?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Grab focus when a fresh session opens, so the user can type right away.
  useEffect(() => {
    if (focusKey) textareaRef.current?.focus();
  }, [focusKey]);

  // Begin listening for approval only after the Jarvis approval announcement
  // has ended, otherwise Whisper could transcribe Cortex's own instructions.
  useEffect(() => {
    const approval = voiceApproval;
    const capture = liveCaptureRef.current;
    if (!approval?.ready || !approval.acceptsVoiceReply) return;
    setLiveVoicePartial('');
    setLiveVoiceState('awaiting_approval');
    if (codexRealtimeRef.current || claudeCall.clientRef.current) return;
    if (!capture) return;
    if (liveVoiceInputMutedRef.current) return;
    void capture.resume().catch(() => {
      setLiveVoiceState('error');
      setLiveVoiceError({ message: 'Could not open the microphone for spoken approval.' });
    });
  }, [voiceApproval]);

  // Keep unsent text with the conversation that owns it. Declared before the
  // effect below so text typed in the commit that navigates is written to the
  // conversation being left. Comparing with the last text keeps a key change
  // (or a Strict Mode replay) from writing anything.
  const composerDraftOwnerRef = useRef<string | null>(null);
  const lastComposerDraftTextRef = useRef(text);
  useEffect(() => {
    if (lastComposerDraftTextRef.current === text) return;
    lastComposerDraftTextRef.current = text;
    if (composerDraftOwnerRef.current) useAppStore.getState().setComposerDraft(composerDraftOwnerRef.current, text);
  }, [text]);

  // Fit the box in the commit that shows restored text, once the textarea is
  // there. The frame callback below does not run while the page is hidden.
  const fitAfterHydrateRef = useRef(false);
  useLayoutEffect(() => {
    if (!fitAfterHydrateRef.current || !textareaRef.current) return;
    fitAfterHydrateRef.current = false;
    autoResize();
  });

  // Each conversation owns its composer. Seed imported-project bootstrap text
  // for its draft, and otherwise bring back what was left unsent there, so a
  // continuation prompt cannot leak into an unrelated web chat.
  //
  // An adoption is not navigation: a draft/pending key becomes its canonical
  // session key when the first turn finishes, which is the same conversation
  // under a new key. Wiping there would discard whatever the user typed while
  // that turn was still running, so keep the composer untouched.
  useEffect(() => {
    const previousKey = composerConversationKeyRef.current;
    composerConversationKeyRef.current = conversationKey;
    const adoptedInPlace = !!previousKey
      && previousKey !== conversationKey
      && !!conversationKey
      && conversationKey === composerAdoptionKeyRef.current;
    const drafts = useAppStore.getState();
    if (adoptedInPlace) {
      const nextOwner = conversationKey;
      if (composerDraftOwnerRef.current) drafts.moveComposerDraft(composerDraftOwnerRef.current, nextOwner);
      composerDraftOwnerRef.current = nextOwner;
      return;
    }
    // A seeded draft keeps its text apart from the provider's plain new chat.
    composerDraftOwnerRef.current = !conversationKey ? null
      : initialText !== undefined ? conversationKey : composerDraftKey(conversationKey);
    const savedText = composerDraftOwnerRef.current ? drafts.composerDrafts[composerDraftOwnerRef.current] : undefined;
    const nextText = initialText !== undefined ? replyComposer.hydrate(initialText) : savedText ?? '';
    fitAfterHydrateRef.current = true;
    setText(nextText);
    setCaret(nextText.length);
    setMentionUserActivated(false);
    const shouldFocus = !!focusKey && initialText !== undefined;
    const frame = window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      autoResize();
      if (!shouldFocus) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationKey, focusKey, initialText]);

  // Each fresh draft owns its own directory field; reset it when a new one opens.
  useEffect(() => {
    if (preserveRealtimeVoiceForConversationChange(
      realtimeVoiceConversationDraftKeyRef.current,
      conversationKey,
      realtimeVoiceConversationAdoptionKeyRef.current,
    )) return;
    setCwdText(cwd ?? '');
    draftRealtimeSessionIdRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationKey]);

  // Opening a draft updates the view owner before its welcome/editable state.
  // Accept the directory when that state arrives without resetting voice state.
  useEffect(() => {
    if (onCwdChange && cwd !== undefined) setCwdText(cwd);
  }, [cwd, onCwdChange]);

  const composerCwd = (onCwdChange ? cwdText : (cwdText || voiceCwd || '')).trim();
  const archmapCwd = composerCwd;

  // Archmap is generated out-of-band by an agent, so detect on project change,
  // window focus, and a small polling interval while this composer is mounted.
  useEffect(() => {
    let cancelled = false;
    let requestId = 0;
    const detect = async () => {
      const detectArchmap = window.claudeSessions?.detectArchmap;
      if (!archmapCwd || !detectArchmap) {
        if (!cancelled) {
          setArchmapPath(null);
          setArchmapChecking(false);
        }
        return;
      }
      const currentRequest = ++requestId;
      setArchmapChecking(true);
      try {
        const result = await detectArchmap(archmapCwd);
        if (!cancelled && currentRequest === requestId) {
          setArchmapPath(result.available && result.path ? result.path : null);
        }
      } catch {
        if (!cancelled && currentRequest === requestId) setArchmapPath(null);
      } finally {
        if (!cancelled && currentRequest === requestId) setArchmapChecking(false);
      }
    };
    const onFocus = () => void detect();
    void detect();
    window.addEventListener('focus', onFocus);
    const interval = window.setInterval(detect, 5_000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.clearInterval(interval);
    };
  }, [archmapCwd]);

  const openDetectedArchmap = async () => {
    if (!archmapPath) return;
    try {
      await window.claudeSessions?.openHtmlPreview?.(archmapPath);
    } catch {
      // The next detection tick reconciles a map removed after this render.
      setArchmapPath(null);
    }
  };

  const changeCwd = (value: string) => {
    setCwdText(value);
    onCwdChange?.(value);
  };

  const chooseCwd = async (create = false) => {
    const pickDirectory = window.claudeSessions?.pickDirectory;
    if (pickDirectory) {
      try {
        const picked = await pickDirectory(create ? 'create' : undefined);
        if (picked) changeCwd(picked);
      } catch {
        // The native picker failed; leave the current directory unchanged.
      }
      return;
    }
    try {
      // Browser-only fallback when Electron's native directory picker is absent.
      cwdDirInputRef.current?.click();
    } catch {
      // Ignore a browser picker failure and leave the current directory unchanged.
    }
  };

  // A failed browser-web POST normally restores the submitted text locally.
  // Navigation can move away before that happens, so reconciliation may
  // explicitly clear an accepted retry or restore the user's chosen draft.
  // The parent acknowledges and removes each command. Applying while present
  // is intentionally idempotent so React Strict Mode's effect replay cannot
  // clear a just-transferred draft after the first setup pass.
  useEffect(() => {
    if (!textCommand) return;
    const nextText = replyComposer.hydrate(textCommand.text);
    setText(nextText);
    setCaret(nextText.length);
    setMentionUserActivated(false);
    setUploadError(null);
    // A send that failed after the user left this chat comes back with why.
    if (textCommand.held) setHeldNotice(textCommand.held);
    else if (textCommand.notice) setBusyNotice(textCommand.notice);
    onTextCommandConsumed?.(textCommand.token);
    const frame = window.requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      autoResize();
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(textareaRef.current.value.length, textareaRef.current.value.length);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onTextCommandConsumed, textCommand]);

  // Pending uploads belong to one conversation. A provider/full-chat handoff
  // must not carry local files into a text-only Gemini/Grok conversation (or
  // leave disabled attachment chips that the user cannot remove). A draft that
  // opens with seeded attachments starts with exactly those.
  useEffect(() => {
    setFiles((current) => {
      current.forEach((file) => file.previewUrl && URL.revokeObjectURL(file.previewUrl));
      return (initialFiles ?? []).map((file) => {
        const isImage = file.type.startsWith('image/');
        return {
          id: `${Date.now()}-${file.name}-${Math.random().toString(36).slice(2)}`,
          file,
          isImage,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        };
      });
    });
    fileDragDepthRef.current = 0;
    setFileDragActive(false);
    setUploadError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationKey]);

  useEffect(() => {
    if (!busy && !attachmentsDisabled) return;
    fileDragDepthRef.current = 0;
    setFileDragActive(false);
  }, [attachmentsDisabled, busy]);

  useEffect(() => {
    const adoptedVoiceOwner = realtimeVoiceOwnedByConversation(
      conversationKey,
      liveVoiceOwnerConversationKeyRef.current,
      liveVoiceRequestedRef.current,
    );
    if (focusKey && !adoptedVoiceOwner) {
      dictation.cancel();
      const capture = liveCaptureRef.current;
      liveCaptureRef.current = null;
      const realtimeCreateAbort = codexRealtimeCreateAbortRef.current;
      codexRealtimeCreateAbortRef.current = null;
      realtimeCreateAbort?.abort();
      const realtime = codexRealtimeRef.current;
      codexRealtimeRef.current = null;
      claudeCall.stop();
      liveTurnInFlightRef.current = false;
      liveVoiceRequestedRef.current = false;
      localTtsLease.release();
      liveVoiceCallPersonaRef.current = null;
      setLiveVoiceCallPersona(null);
      liveVoiceGenerationRef.current += 1;
      if (liveVoiceReconnectTimerRef.current !== null) window.clearTimeout(liveVoiceReconnectTimerRef.current);
      void capture?.destroy();
      void realtime?.destroy({ keepExecutorTurn: true });
      if (realtime || realtimeCreateAbort) {
        onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
        onRealtimeVoiceApprovalRef.current?.(null);
      }
      setLiveVoiceState('idle');
      setLiveVoiceSetupRequested(false);
      setLiveVoicePartial('');
      setLiveVoiceFilterState('off');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const { fitTextarea: autoResize, onHandlePointerDown, onHandleDoubleClick } = useComposerResizableHeight(textareaRef);

  const addFiles = (picked: FileList | readonly File[] | null) => {
    if (!picked?.length) return;
    setUploadError(null);
    const next: PendingFile[] = Array.from(picked).map((file) => {
      const isImage = file.type.startsWith('image/');
      return {
        id: `${Date.now()}-${file.name}-${Math.random().toString(36).slice(2)}`,
        file,
        isImage,
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
      };
    });
    setFiles((prev) => [...prev, ...next]);
  };

  const isFileDrag = (dataTransfer: DataTransfer) => (
    Array.from(dataTransfer.types).includes('Files')
  );

  const onFileDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (busy || attachmentsDisabled) {
      event.dataTransfer.dropEffect = 'none';
      return;
    }
    fileDragDepthRef.current += 1;
    setFileDragActive(true);
  };

  const onFileDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = busy || attachmentsDisabled ? 'none' : 'copy';
  };

  const onFileDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    // Some browser/OS combinations clear DataTransfer.types on dragleave.
    // Once this composer owns a file drag, unwind the nesting counter anyway.
    if (fileDragDepthRef.current === 0) return;
    event.preventDefault();
    event.stopPropagation();
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    if (fileDragDepthRef.current === 0) setFileDragActive(false);
  };

  const onFileDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer) && event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    fileDragDepthRef.current = 0;
    setFileDragActive(false);
    if (busy || attachmentsDisabled) return;
    addFiles(event.dataTransfer.files);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  // Splice dictated text into the draft at the selection captured when
  // recording started, padding with spaces so words never run together.
  const withTranscript = (draft: string, transcript: string) => {
    const range = insertRangeRef.current;
    const start = Math.max(0, Math.min(range?.start ?? draft.length, draft.length));
    const end = Math.max(start, Math.min(range?.end ?? start, draft.length));
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    const prefix = before && !/\s$/.test(before) ? ' ' : '';
    const suffix = after && !/^\s/.test(after) ? ' ' : '';
    return before + prefix + transcript + suffix + after;
  };

  const applyDictation = (transcript: string, mode: DictationFinish) => {
    const nextText = withTranscript(text, transcript);
    // The turn may have changed while transcribing; if it can no longer be
    // sent, keep the words in the box rather than dropping them.
    if (mode === 'send' && canSubmitDictation) {
      void submitDraft(nextText, 'voice');
      return;
    }
    setText(nextText);
    setCaret(nextText.length);
    requestAnimationFrame(() => {
      autoResize();
      textareaRef.current?.setSelectionRange(nextText.length, nextText.length);
      textareaRef.current?.focus();
    });
  };

  const startDictation = () => {
    if (busy || dictating) return;
    const el = textareaRef.current;
    insertRangeRef.current = {
      start: el?.selectionStart ?? text.length,
      end: el?.selectionEnd ?? text.length,
    };
    void dictation.start();
  };

  const finishDictation = (mode: DictationFinish) => {
    if (mode === 'send' && !canSendDictation) return;
    dictation.finish(mode);
  };

  const cancelDictation = () => {
    dictation.cancel();
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const stopLiveVoice = useCallback(async ({
    preserveComposerSelection = false,
    keepExecutorTurn = false,
  }: { preserveComposerSelection?: boolean; keepExecutorTurn?: boolean } = {}) => {
    const capture = liveCaptureRef.current;
    liveCaptureRef.current = null;
    const realtimeCreateAbort = codexRealtimeCreateAbortRef.current;
    codexRealtimeCreateAbortRef.current = null;
    realtimeCreateAbort?.abort();
    const realtime = codexRealtimeRef.current;
    codexRealtimeRef.current = null;
    claudeCall.stop();
    setActiveVoiceProvider(null);
    diveComputerRef.current = false;
    const audioContext = liveAudioContextRef.current;
    liveAudioContextRef.current = null;
    liveTurnInFlightRef.current = false;
    liveTurnEpochRef.current = 0;
    liveVoiceRequestedRef.current = false;
    localTtsLease.release();
    liveVoiceCallPersonaRef.current = null;
    setLiveVoiceCallPersona(null);
    liveVoiceGenerationRef.current += 1;
    liveVoicePreferenceRef.current = null;
    liveVoiceReconnectAttemptsRef.current = 0;
    liveVoiceBusyRetryAttemptsRef.current = 0;
    liveVoiceInputMutedRef.current = false;
    liveVoiceOutputMutedRef.current = false;
    setLiveVoiceInputMuted(false);
    setLiveVoiceOutputMuted(false);
    voicePlayback.cancel();
    voicePlayback.setOutputMuted(false);
    if (liveVoiceReconnectTimerRef.current !== null) {
      window.clearTimeout(liveVoiceReconnectTimerRef.current);
      liveVoiceReconnectTimerRef.current = null;
    }
    if (liveVoiceBusyRetryTimerRef.current !== null) {
      window.clearTimeout(liveVoiceBusyRetryTimerRef.current);
      liveVoiceBusyRetryTimerRef.current = null;
    }
    if (liveVoiceCapabilityRefreshTimerRef.current !== null) {
      window.clearTimeout(liveVoiceCapabilityRefreshTimerRef.current);
      liveVoiceCapabilityRefreshTimerRef.current = null;
    }
    setLiveVoiceState('idle');
    if (!preserveComposerSelection) setLiveVoiceSetupRequested(false);
    setLiveVoiceError(null);
    setLiveVoicePartial('');
    setLiveVoiceFallbackNotice(null);
    setLiveVoiceFilterState('off');
    liveVoiceCapabilityRef.current = null;
    setLiveVoiceCapability(null);
    setLiveVoiceCommandCopied(false);
    setJarvisVoiceOpen(false);
    onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
    onRealtimeVoiceApprovalRef.current?.(null);
    await Promise.all([capture?.destroy(), realtime?.destroy({ keepExecutorTurn })]);
    onRealtimeVoiceCallStoppedRef.current?.();
    await audioContext?.close();
    liveVoiceOwnerConversationKeyRef.current = null;
    realtimeVoiceConversationAdoptionKeyRef.current = null;
    realtimeVoiceConversationDraftKeyRef.current = null;
  }, [localTtsLease, claudeCall.stop]);

  useLayoutEffect(() => {
    const previousKey = previousVoiceConversationKeyRef.current;
    previousVoiceConversationKeyRef.current = conversationKey;
    if (previousKey === conversationKey) return;
    const adoptedInPlace = preserveRealtimeVoiceForConversationChange(
      previousKey,
      conversationKey,
      realtimeVoiceConversationAdoptionKeyRef.current,
    );
    realtimeVoiceConversationAdoptionKeyRef.current = null;
    realtimeVoiceConversationDraftKeyRef.current = null;
    if (adoptedInPlace) return;
    // A Claude call's first task promotes its own draft into a session.
    if (claudeCall.clientRef.current && conversationKey === composerAdoptionKeyRef.current) {
      liveVoiceOwnerConversationKeyRef.current = conversationKey ?? null;
      return;
    }
    setLiveVoiceSetupRequested(false);

    // Existing-session navigation reuses this ChatInput instance. Invalidate
    // the generation and destroy both transports immediately so events/mic
    // from session A cannot mutate or render inside session B. A task the
    // call already handed to session A keeps running there, like a typed turn.
    if (
      liveVoiceRequestedRef.current
      || liveCaptureRef.current
      || codexRealtimeRef.current
      || codexRealtimeCreateAbortRef.current
      || liveVoiceOwnerConversationKeyRef.current !== null
      || liveVoiceStateRef.current !== 'idle'
    ) {
      void stopLiveVoice({ keepExecutorTurn: true });
    }
  }, [conversationKey, stopLiveVoice]);

  useEffect(() => {
    const activePreference = liveVoicePreferenceRef.current;
    const nextPreference = voiceMode ?? DEFAULT_VOICE_MODE_PREFERENCE;
    if (!liveVoiceRequestedRef.current || !activePreference || activePreference === nextPreference) return;

    // WebRTC and the local MicVAD/Pocket path are separate transports. They
    // cannot be retargeted safely after a Settings change, and automatic
    // restart would lose Chromium's user-gesture guarantee for microphone and
    // audio playback. Stop the stale transport and make the required restart
    // explicit instead.
    const stoppedGeneration = liveVoiceGenerationRef.current + 1;
    void stopLiveVoice().then(() => {
      // Do not let a delayed teardown banner overwrite a new, user-started
      // realtime session.
      if (!liveVoiceRequestedRef.current && liveVoiceGenerationRef.current === stoppedGeneration) {
        setLiveVoiceFallbackNotice('Voice mode changed. Start Live voice again to use the new mode.');
      }
    });
  }, [stopLiveVoice, voiceMode]);

  const prepareVoiceContext = liveVoiceState !== 'idle' && liveVoiceState !== 'error';
  useEffect(() => {
    if (!liveVoiceEnabled || !liveVoiceSupported || busy || voiceMode === 'stt-tts') return;
    const cwdForVoice = (voiceCwdRef.current || cwdText || '').trim();
    const provider = voiceProvider ?? 'codex';
    if (!cwdForVoice) return;
    const controller = new AbortController();
    void fetch('/api/voice/realtime/prewarm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}),
      },
      body: JSON.stringify({ cwd: cwdForVoice, provider, slug: voiceSlug, sessionId: voiceSessionId,
        prepareContext: prepareVoiceContext && liveVoiceRequestedRef.current }),
      signal: controller.signal,
    }).catch(() => { });
    return () => controller.abort();
  }, [busy, cwdText, liveVoiceEnabled, liveVoiceSupported, voiceMode, voiceProvider, voiceSlug, voiceSessionId, prepareVoiceContext]);

  const loadVoiceCapability = async (options: { forceLocal?: boolean; warm?: boolean; refreshTts?: boolean } = {}): Promise<VoiceCapability> => {
    const params = new URLSearchParams();
    if (voiceProvider) params.set('engine', voiceProvider);
    if (voiceSlug) params.set('slug', voiceSlug);
    if (voiceSessionId) params.set('sessionId', voiceSessionId);
    const cwdForVoice = (voiceCwdRef.current || cwdText || '').trim();
    if (cwdForVoice) params.set('cwd', cwdForVoice);
    if (options.forceLocal) params.set('fallback', 'local');
    if (options.warm) params.set('warm', '1');
    if (options.refreshTts) params.set('refresh', '1');
    const leaseId = options.warm && liveVoiceRequestedRef.current ? localTtsLease.currentId : null;
    if (leaseId) params.set('lease', leaseId);
    const suffix = params.size ? `?${params}` : '';
    const res = await fetch(`/api/voice/capability${suffix}`, {
      headers: options.warm ? { 'x-cortex-voice-active': '1' } : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || typeof data !== 'object') {
      throw Object.assign(new Error(typeof data?.error === 'string' ? data.error : 'Could not read voice capability'),
        { code: typeof data?.code === 'string' ? data.code : '' });
    }
    if ((data as VoiceCapability).mode === 'stt-tts') localTtsLease.activate(leaseId);
    return data as VoiceCapability;
  };

  const normalizeFinalVoiceTranscript = async (raw: string): Promise<string> => {
    const cwdForVoice = (voiceCwdRef.current || cwdText || '').trim();
    if (!cwdForVoice) return raw;
    try {
      const cached = voiceVocabCacheRef.current;
      const entries = cached && cached.cwd === cwdForVoice && Date.now() - cached.at < 60_000
        ? cached.entries
        : await fetch(`/api/voice/vocab?cwd=${encodeURIComponent(cwdForVoice)}`)
          .then((res) => res.ok ? res.json() : { entries: [] })
          .then((data) => Array.isArray(data.entries) ? data.entries as VoiceVocabEntry[] : []);
      voiceVocabCacheRef.current = { cwd: cwdForVoice, at: Date.now(), entries };
      const normalized = normalizeTranscript(raw, entries);
      return normalized.normalized;
    } catch {
      return raw;
    }
  };

  const copyLiveVoiceInstallCommand = async () => {
    const command = liveVoiceError?.installCommand;
    if (!command) return;
    try {
      const nativeWrite = window.claudeSessions?.clipboard?.writeText;
      if (nativeWrite) await nativeWrite(command);
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(command);
      else throw new Error('Clipboard access is unavailable');
      setLiveVoiceCommandCopied(true);
      if (liveVoiceCopyTimerRef.current !== null) window.clearTimeout(liveVoiceCopyTimerRef.current);
      liveVoiceCopyTimerRef.current = window.setTimeout(() => setLiveVoiceCommandCopied(false), 1_800);
    } catch {
      // The command stays visible, so a blocked clipboard does not hide the
      // actual recovery path behind another error message.
    }
  };

  const installLiveVoice = async () => {
    if (liveVoiceInstalling) return;
    const nativeApi = window as unknown as {
      claudeSessions?: {
        voice?: {
          install?: () => Promise<VoiceBridgeStatus>;
          onInstallProgress?: (callback: (progress: VoiceInstallProgress) => void) => () => void;
        };
      };
    };
    const voice = nativeApi.claudeSessions?.voice;
    const install = voice?.install;
    if (!install) {
      setLiveVoiceError((current) => ({
        message: 'Automatic Whisper setup is available in the Cortex desktop app only.',
        ...(current?.installCommand ? { installCommand: current.installCommand } : {}),
      }));
      return;
    }
    const recoveryCommand = liveVoiceError?.installCommand;
    setLiveVoiceInstalling(true);
    setLiveVoiceInstallProgress({ stage: 'preparing_runtime' });
    setLiveVoiceInstallPercent(liveVoiceInstallStagePercent('preparing_runtime'));
    setLiveVoiceError(null);
    const unsubscribe = voice?.onInstallProgress?.((progress) => {
      setLiveVoiceInstallProgress(progress);
      setLiveVoiceInstallPercent((current) => Math.max(current,
        progress.stage === 'runtime_download' && progress.totalBytes && progress.receivedBytes
          ? 8 + Math.round((progress.receivedBytes / progress.totalBytes) * 44)
          : liveVoiceInstallStagePercent(progress.stage)));
    });
    try {
      const status = await install();
      if (status.state === 'ready') {
        setLiveVoiceState('idle');
        setLiveVoiceError(null);
        setLiveVoiceCommandCopied(false);
      } else {
        setLiveVoiceState('error');
        setLiveVoiceError(failureFromVoiceStatus(status));
      }
    } catch (error) {
      setLiveVoiceState('error');
      setLiveVoiceError({
        message: error instanceof Error ? error.message : 'Could not install Whisper. Try again or copy the command instead.',
        ...(recoveryCommand ? { installCommand: recoveryCommand, canAutoInstall: true } : {}),
      });
    } finally {
      unsubscribe?.();
      setLiveVoiceInstalling(false);
      setLiveVoiceInstallProgress(null);
      setLiveVoiceInstallPercent(0);
    }
  };

  const {
    starting: localVoiceRepairStarting,
    progress: localVoiceRepairProgress,
    error: localVoiceRepairError,
    install: installLocalJarvisVoice,
  } = useLocalVoiceInstall();
  const applyReadyVoiceCapability = (capability: VoiceCapability) => {
    liveVoiceCapabilityRef.current = capability;
    setLiveVoiceCapability(capability);
    if (liveCaptureRef.current) {
      voicePlayback.configure({
        tts: playbackProviderForVoiceCapability(capability),
        duplex: capability.duplex,
        audioContext: liveAudioContextRef.current,
        voiceFilter: voiceFilterRef.current,
      });
    }
  };
  // Nothing can speak and the offline voice is missing: ask once (Codex or download).
  useVoiceModelGateTrigger({
    capability: liveVoiceCapability,
    liveVoiceRequested: liveVoiceState === 'armed' || liveVoiceSetupRequested,
    loadCapability: () => loadVoiceCapability({ forceLocal: true, warm: true, refreshTts: true }),
    onReady: applyReadyVoiceCapability,
  });

  const localJarvisVoiceUnavailable = liveVoiceCapability?.tts === 'none'
    && liveVoiceCapability.ttsState === 'unavailable';
  const shouldShowLocalJarvisVoiceStatus = liveVoiceCapability?.tts === 'none'
    && (liveVoiceState === 'armed' || (liveVoiceSetupRequested && localJarvisVoiceUnavailable));
  const canRepairLocalJarvisVoice = typeof window !== 'undefined'
    && !!(window as unknown as { claudeSessions?: { voice?: unknown } }).claudeSessions?.voice
    && localJarvisVoiceUnavailable;
  const speechSetupNeeded = liveVoiceInstalling || Boolean(liveVoiceError?.canAutoInstall || liveVoiceError?.installCommand);
  // The offline voice is now handled by the VoiceModelGate prompt, not the Pocket setup card.
  const jarvisSetupNeeded = localVoiceRepairStarting || Boolean(localVoiceRepairError);
  useEffect(() => {
    if (liveVoiceSetupRequested && (speechSetupNeeded || jarvisSetupNeeded)) setVoiceSetupOpen(true);
  }, [liveVoiceSetupRequested, speechSetupNeeded, jarvisSetupNeeded, liveVoiceError?.message, localVoiceRepairError]);
  useEffect(() => {
    if (!speechSetupNeeded && !jarvisSetupNeeded) setVoiceSetupOpen(false);
  }, [speechSetupNeeded, jarvisSetupNeeded]);

  const beginLiveVoiceTurn = async (
    capture: RealtimeVoiceCapture,
    transcript: string,
    language: string,
    confidence?: number,
    epoch = liveVoiceEpochRef.current,
  ) => {
    if (epoch !== liveVoiceEpochRef.current) return;
    ensureTurnMetrics();
    const text = (await normalizeFinalVoiceTranscript(transcript.trim())).trim();
    setTurnKind(classifyVoiceTurn(text));
    const approval = voiceApprovalRef.current;
    if (approval?.ready && approval.acceptsVoiceReply) {
      const stage = approval.stage ?? 'action';
      if (stage === 'approve-all-confirmation' && approval.challengeExpiresAt && Date.now() > approval.challengeExpiresAt) {
        await capture.pause();
        setLiveVoiceState('awaiting_approval');
        setLiveVoicePartial('Approve-all confirmation expired. Use the on-screen card.');
        return;
      }
      if (stage === 'approve-all-confirmation'
        && approval.challengeCallGeneration !== undefined
        && approval.challengeCallGeneration !== liveVoiceGenerationRef.current) {
        await capture.pause();
        return;
      }
      const reply = parseVoiceApprovalReply(
        text,
        approval.language,
        confidence,
        stage,
        isVoiceApprovalDestructive(approval),
      );
      if (reply === 'retry') {
        setLiveVoiceState('awaiting_approval');
        setLiveVoicePartial(stage === 'approve-all-confirmation'
          ? voiceApproveAllConfirmationPrompt(approval.language)
          : 'Say “confirm”, “approve all”, or “deny”.');
        if (!liveVoiceInputMutedRef.current) await capture.resume();
        return;
      }
      if (reply === 'cancel') {
        await capture.pause();
        if (realtimeApprovalCaptureRef.current === capture) await closeRealtimeApprovalCapture(true);
        setLiveVoiceState('awaiting_approval');
        setLiveVoicePartial('Approve-all confirmation cancelled. The approval card is still waiting.');
        return;
      }
      if (reply === 'approve_all' && stage === 'action') {
        await capture.pause();
        const challenged = {
          ...approval,
          stage: 'approve-all-confirmation' as const,
          challengeExpiresAt: Date.now() + 15_000,
          challengeNonce: crypto.randomUUID(),
          challengeCallGeneration: liveVoiceGenerationRef.current,
        };
        voiceApprovalRef.current = challenged;
        setLiveVoiceState('awaiting_approval');
        await voicePlayback.announce(voiceApproveAllConfirmationPrompt(approval.language), approval.language);
        if (voiceApprovalRef.current?.id === approval.id && !liveVoiceInputMutedRef.current) await capture.resume();
        return;
      }
      await capture.pause();
      if (realtimeApprovalCaptureRef.current === capture) await closeRealtimeApprovalCapture(true);
      setLiveVoicePartial('');
      setLiveVoiceState('thinking');
      const resolved = await onVoiceApprovalDecision?.(approval.id, reply);
      if (reply === 'approve_all' && resolved !== false) {
        await voicePlayback.announce(
          'Approve all is now enabled for this conversation.',
          approval.language,
        );
      }
      return;
    }
    if (liveTurnInFlightRef.current) return;
    if (!text) {
      setLiveVoiceState('armed');
      if (!liveVoiceInputMutedRef.current) await capture.resume();
      return;
    }
    liveTurnInFlightRef.current = true;
    liveTurnEpochRef.current = epoch;
    let shouldRearmCapture = false;
    const voiceDuplexActive = () => liveVoiceCapabilityRef.current?.duplex === true && voicePlayback.isDuplex();
    try {
      if (!voiceDuplexActive()) await capture.pause();
      setLiveVoicePartial('');
      setLiveVoiceState('thinking');
      await onSendRef.current(text, undefined, {
        voice: true,
        // A warming local daemon can complete before this short agent turn
        // finishes. Preserve one bounded PCM attempt instead of permanently
        // marking the turn text-only at the moment capture was armed.
        voiceSpoken: playbackProviderForVoiceCapability(liveVoiceCapabilityRef.current) !== 'none',
        language,
        narration: liveVoiceNarrationRef.current,
        interruptedHeardPrefix: interruptedHeardPrefixRef.current,
      });
      interruptedHeardPrefixRef.current = '';
      const duplexAfterSend = voiceDuplexActive();
      shouldRearmCapture = !duplexAfterSend && liveCaptureRef.current === capture && liveVoiceRequestedRef.current;
      if (duplexAfterSend && liveCaptureRef.current === capture && liveVoiceRequestedRef.current && epoch === liveVoiceEpochRef.current) {
        setLiveVoiceState('armed');
      }
    } catch (error) {
      if (liveCaptureRef.current === capture) {
        setLiveVoiceState('error');
        setLiveVoiceError({ message: error instanceof Error ? error.message : 'Voice turn failed' });
      }
    } finally {
      if (liveTurnEpochRef.current === epoch) {
        liveTurnInFlightRef.current = false;
        liveTurnEpochRef.current = 0;
      }
      if (shouldRearmCapture) void rearmLiveVoiceCapture(capture);
      if (liveVoiceRequestedRef.current && liveCaptureRef.current === capture) {
        scheduleVoiceCapabilityRefresh();
      }
    }
  };

  const closeRealtimeApprovalCapture = async (restoreRealtimeMic: boolean) => {
    const capture = realtimeApprovalCaptureRef.current;
    realtimeApprovalCaptureRef.current = null;
    await capture?.destroy().catch(() => { });
    if (restoreRealtimeMic && !liveVoiceInputMutedRef.current) {
      approvalMutedRealtimeMicRef.current = false;
      codexRealtimeRef.current?.setInputMuted(false);
    }
  };

  const startRealtimeApprovalCapture = async (approvalId: string) => {
    const realtime = codexRealtimeRef.current;
    const approval = voiceApprovalRef.current;
    if (!realtime || approval?.id !== approvalId || realtimeApprovalCaptureRef.current) return;
    const nativeApi = window as unknown as {
      claudeSessions?: { voice?: { getConnection?: () => Promise<VoiceBridgeConnection | null> } };
    };
    let clonedInput: MediaStream | null = null;
    try {
      const connection = await nativeApi.claudeSessions?.voice?.getConnection?.();
      if (!connection?.url || !connection.token) throw new Error('Local approval STT is unavailable');
      clonedInput = realtime.cloneInputStream();
      let capture: RealtimeVoiceCapture;
      capture = await RealtimeVoiceCapture.create(connection, {
        onMessage: (message) => {
          if (message.t === 'partial') {
            setLiveVoicePartial(message.text);
          } else if (message.t === 'final') {
            void beginLiveVoiceTurn(
              capture,
              message.text,
              normalizeVoiceLanguage(message.language),
              message.confidence,
            );
          } else if (message.t === 'error') {
            void closeRealtimeApprovalCapture(true);
            setLiveVoicePartial('Voice approval is unavailable. Use the on-screen approval card.');
          }
        },
        onSpeechStart: () => setLiveVoiceState('capturing'),
        onSpeechEnd: () => setLiveVoiceState('awaiting_approval'),
        onMisfire: () => setLiveVoiceState('awaiting_approval'),
      }, liveAudioContextRef.current ?? undefined, clonedInput);
      if (voiceApprovalRef.current?.id !== approvalId || codexRealtimeRef.current !== realtime) {
        await capture.destroy();
        return;
      }
      realtimeApprovalCaptureRef.current = capture;
      setLiveVoiceState('awaiting_approval');
    } catch {
      for (const track of clonedInput?.getTracks() || []) track.stop();
      await closeRealtimeApprovalCapture(true);
      setLiveVoicePartial('Local voice recognition is unavailable. Use the on-screen approval card.');
    }
  };

  useEffect(() => {
    if (voiceApproval) return;
    // Restore on the mute, not on the capture. The capture is best-effort --
    // it needs the local STT bridge, and it is skipped outright when the
    // approval resolves before the announcement finishes -- but the mute
    // always happened, so this is the only reliable place to undo it.
    if (!realtimeApprovalCaptureRef.current && !approvalMutedRealtimeMicRef.current) return;
    void closeRealtimeApprovalCapture(true);
  }, [voiceApproval]);

  const scheduleLiveVoiceReconnect = () => {
    if (
      !liveVoiceRequestedRef.current
      || !liveVoiceRunOwnsConversation()
      || liveTurnInFlightRef.current
      || liveVoiceReconnectTimerRef.current !== null
    ) return;
    const attempt = liveVoiceReconnectAttemptsRef.current + 1;
    if (attempt > 3) return;
    liveVoiceReconnectAttemptsRef.current = attempt;
    const capture = liveCaptureRef.current;
    liveCaptureRef.current = null;
    void capture?.destroy();
    setLiveVoiceError(null);
    setLiveVoicePartial(`Reconnecting voice (${attempt}/3)…`);
    setLiveVoiceState('arming');
    liveVoiceReconnectTimerRef.current = window.setTimeout(() => {
      liveVoiceReconnectTimerRef.current = null;
      if (!liveVoiceRequestedRef.current || !liveVoiceRunOwnsConversation()) return;
      void latestStartLiveVoiceRef.current?.(true);
    }, attempt * 500);
  };

  const scheduleVoiceCapabilityRefresh = () => {
    if (!liveVoiceRunOwnsConversation() || liveVoiceCapabilityRefreshTimerRef.current !== null) return;
    liveVoiceCapabilityRefreshTimerRef.current = window.setTimeout(async () => {
      liveVoiceCapabilityRefreshTimerRef.current = null;
      if (!liveVoiceRequestedRef.current || !liveCaptureRef.current || !liveVoiceRunOwnsConversation()) return;
      if (liveTurnInFlightRef.current) {
        scheduleVoiceCapabilityRefresh();
        return;
      }
      try {
        const capability = await loadVoiceCapability({ warm: true });
        liveVoiceCapabilityRef.current = capability;
        setLiveVoiceCapability(capability);
        voicePlayback.configure({
          tts: playbackProviderForVoiceCapability(capability),
          duplex: capability.duplex,
          audioContext: liveAudioContextRef.current,
          voiceFilter: voiceFilterRef.current,
        });
        if (capability.tts !== 'pcm') scheduleVoiceCapabilityRefresh();
      } catch {
        scheduleVoiceCapabilityRefresh();
      }
    }, 5_000);
  };

  const openCodexRealtimeVoice = async (capability: VoiceCapability, generation: number, claudeFallback = false) => {
    let realtimeConnected = false;
    const currentRun = () => isRealtimeVoiceRunCurrent(
      liveVoiceRequestedRef.current,
      liveVoiceGenerationRef.current,
      generation,
      liveVoiceRunOwnsConversation(),
    );
    const existingSessionId = voiceSessionId?.trim();
    const sessionId = existingSessionId || draftRealtimeSessionIdRef.current || `draft-voice-${crypto.randomUUID()}`;
    if (!existingSessionId && !draftRealtimeSessionIdRef.current) draftRealtimeSessionIdRef.current = sessionId;
    // Existing sessions are bound server-side to a canonical provider cwd.
    // Prefer that value over renderer state, which can briefly lag navigation.
    const cwdForVoice = (capability.workingDirectory || voiceCwdRef.current || cwdText || '').trim();
    if (!cwdForVoice) {
      throw new Error(`${realtimeTransportLabel} requires a working directory.`);
    }
    const createAbort = new AbortController();
    codexRealtimeCreateAbortRef.current?.abort();
    codexRealtimeCreateAbortRef.current = createAbort;
    let realtime: CodexRealtimeClient | null = null;
    const connectionTimers = [
      window.setTimeout(() => { if (currentRun()) setLiveVoicePartial('Connecting…'); }, 3_000),
      window.setTimeout(() => { if (currentRun()) setLiveVoicePartial('Still connecting…'); }, 6_000),
    ];
    const clearConnectionTimers = () => {
      for (const timer of connectionTimers) window.clearTimeout(timer);
    };
    const setRealtimeState = (state: VoiceConversationState) => {
      if (!currentRun()) return;
      liveVoiceStateRef.current = state;
      setLiveVoiceState(state);
    };
    const terminateRealtimeVoice = (failure: string | null) => {
      if (!currentRun()) return;
      if (codexRealtimeCreateAbortRef.current === createAbort) {
        codexRealtimeCreateAbortRef.current = null;
        createAbort.abort();
      }
      const current = codexRealtimeRef.current;
      codexRealtimeRef.current = null;
      liveVoiceRequestedRef.current = false;
      localTtsLease.release();
      liveVoiceCallPersonaRef.current = null;
      setLiveVoiceCallPersona(null);
      liveVoiceGenerationRef.current += 1;
      liveVoiceOwnerConversationKeyRef.current = null;
      realtimeVoiceConversationAdoptionKeyRef.current = null;
      realtimeVoiceConversationDraftKeyRef.current = null;
      liveVoicePreferenceRef.current = null;
      liveTurnInFlightRef.current = false;
      liveTurnEpochRef.current = 0;
      setLiveVoicePartial('');
      setLiveVoiceFilterState('off');
      onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
      onRealtimeVoiceApprovalRef.current?.(null);
      void current?.destroy();
      if (failure) {
        setLiveVoiceError({ message: failure });
        liveVoiceStateRef.current = 'error';
        setLiveVoiceState('error');
      } else {
        setLiveVoiceError(null);
        setLiveVoiceSetupRequested(false);
        liveVoiceStateRef.current = 'idle';
        setLiveVoiceState('idle');
      }
    };
    try {
      onRealtimeVoiceApprovalRef.current?.(null);
      realtimeRawUserPartialChunksRef.current = [];
      realtimeNormalizedUserPartialChunksRef.current = [];
      onRealtimeVoiceUiInputRef.current?.({
        kind: 'call_started',
        relayMode: !usesNativeRealtimeExecutor(voiceProvider ?? 'codex'),
      });
      const sentComputerControl = diveVoiceComputerControl(voiceComputerControlRef.current, diveComputerRef.current);
      realtime = await CodexRealtimeClient.create({
        sessionId,
        cwd: cwdForVoice,
        voice: voiceName?.trim() || '',
        provider: voiceProvider ?? 'codex',
        slug: voiceSlug?.trim() || '',
        permissionMode: permissionMode ?? 'default',
        ponytailMode,
        voiceMode: voiceMode ?? 'auto',
        voiceFilter: voiceFilterRef.current,
        voicePersona: liveVoiceCallPersonaRef.current ?? normalizeRealtimePersona(voicePersona),
        computerControl: sentComputerControl,
        dive: isDiveVoiceTurn(diveComputerRef.current),
        obsidian: voiceObsidian,
        capforge: voiceCapforge,
        cortexBuilder: voiceCortexBuilder,
        surface: surface === 'chat-hud' ? 'chat-hud' : liveVoiceCallSurfaceRef.current ?? undefined,
        audioContext: liveAudioContextRef.current ?? undefined,
        inputMuted: liveVoiceInputMutedRef.current,
        outputMuted: liveVoiceOutputMutedRef.current,
        signal: createAbort.signal,
      }, {
        onConnected: () => {
          realtimeConnected = true;
          clearConnectionTimers();
          if (currentRun()) setLiveVoicePartial('');
          setRealtimeState('armed');
          // Enabled while the start was in flight: the server may have saved
          // the older value over it, so save it again now the call exists.
          if (currentRun() && !sentComputerControl && voiceComputerControlRef.current) {
            void onEnableComputerControlForVoice?.();
          }
        },
        onVoiceFilterState: (state) => {
          if (currentRun()) setLiveVoiceFilterState(state);
        },
        onRecoveryNoticeActive: (active) => setRealtimeState(active ? 'arming' : 'armed'),
        onRecoveryNeeded: () => {
          if (!currentRun()) return;
          if (liveVoiceReconnectAttemptsRef.current >= 3) {
            terminateRealtimeVoice('Voice could not finish the turn. Start voice again and repeat your question.');
            return;
          }
          const recoveryGeneration = ++liveVoiceGenerationRef.current;
          const previous = codexRealtimeRef.current;
          codexRealtimeRef.current = null;
          codexRealtimeCreateAbortRef.current = null;
          createAbort.abort();
          realtimeRecoveryNoticeRef.current = true;
          const partial = realtimeRawUserPartialChunksRef.current.join('');
          if (partial.trim()) realtimeRecoveryLocaleRef.current = relayLocale(partial);
          onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
          setLiveVoicePartial('Reconnecting voice…');
          setLiveVoiceState('arming');
          void (previous?.destroy({ keepExecutorTurn: true }) ?? Promise.resolve()).catch(() => {}).finally(() => {
            if (liveVoiceRequestedRef.current && liveVoiceGenerationRef.current === recoveryGeneration
              && liveVoiceRunOwnsConversation()) scheduleLiveVoiceReconnect();
          });
        },
        onConnectionFailed: () => {
          if (claudeFallback && !realtimeConnected && currentRun()) {
            terminateRealtimeVoice(null);
            forcedVoiceProviderRef.current = 'claude';
            window.setTimeout(() => void latestStartLiveVoiceRef.current?.(), 0);
            return;
          }
          terminateRealtimeVoice(`${realtimeTransportLabel} connection was lost. Try starting it again.`);
        },
        onEvent: (event) => {
          if (!currentRun()) return;
          onRealtimeVoiceUiInputRef.current?.({ kind: 'normalized', event });
          if (event.type === 'audio_control') {
            const action = typeof event.action === 'string' ? event.action : '';
            if (action === 'mute_microphone') {
              // Model-originated microphone control is intentionally one-way.
              // Repeated tool delivery is idempotent and only a user click can
              // enter the manual unmute branch below.
              liveVoiceInputMutedRef.current = true;
              setLiveVoiceInputMuted(true);
              realtime?.setInputMuted(true);
            } else if (action === 'deafen_output' || action === 'undeafen_output') {
              const muted = action === 'deafen_output';
              liveVoiceOutputMutedRef.current = muted;
              setLiveVoiceOutputMuted(muted);
              realtime?.setOutputMuted(muted);
              voicePlayback.setOutputMuted(muted);
            }
            return;
          }
          if (event.type === 'computer_settings') {
            voiceComputerChanged({
              computerControl: typeof event.computerControl === 'boolean' ? event.computerControl : undefined,
              computerBackend: isComputerBackend(event.computerBackend) ? event.computerBackend : undefined,
            });
            // Reloads the session, so the Computer toggle and provider picker follow the voice.
            onRealtimeVoiceTurnCompletedRef.current?.();
            return;
          }
          if (event.type === 'open_jarvis_live') {
            const returnTo = (voiceExecutor === 'codex' || voiceExecutor === 'claude') && voiceSlug?.trim() && voiceSessionId?.trim()
              ? { provider: voiceExecutor, slug: voiceSlug.trim(), sessionId: voiceSessionId.trim(), title: '' }
              : null;
            // This microphone is released before Jarvis Live takes its own.
            void openJarvisLiveFromVoice(returnTo, stopJarvisVoice).then((failure) => {
              if (failure) setLiveVoiceError({ message: failure });
            });
            return;
          }
          if (event.type === 'browser_opened') {
            onRealtimeBrowserOpenedRef.current?.();
            return;
          }
          const role = typeof event.role === 'string' ? event.role : '';
          if (event.type === 'transcript' && role === 'user' && typeof event.delta === 'string') {
            appendRealtimeUserPartial('normalized', event.delta);
            return;
          }
          if (event.type === 'transcript_done' && role === 'user' && typeof event.text === 'string') {
            realtimeRawUserPartialChunksRef.current = [];
            realtimeNormalizedUserPartialChunksRef.current = [];
            setLiveVoicePartial(event.text);
            // Realtime transcript events expose no calibrated recognition
            // confidence. Keep its approval card actionable but click-only
            // rather than treating an unscored word as a permission decision.
            return;
          }
          if (event.type === 'turn_completed' || event.type === 'executor_completed') {
            setRealtimeState('armed');
            onRealtimeVoiceTurnCompletedRef.current?.();
            return;
          }
          if (event.type === 'approval') {
            const kind = event.kind;
            const approval: RealtimeVoiceApproval | null = (
              typeof event.id === 'string'
              && typeof event.title === 'string'
              && (kind === 'command' || kind === 'file' || kind === 'tool' || kind === 'plan')
            ) ? {
              id: event.id,
              kind,
              title: event.title,
              ...(typeof event.command === 'string' ? { command: event.command } : {}),
              ...(typeof event.reason === 'string' ? { reason: event.reason } : {}),
            } : null;
            if (!approval) return;
            onRealtimeVoiceApprovalRef.current?.(approval);
            // Realtime transcripts do not supply a calibrated locale. Reuse
            // the active voice approval locale when one exists; the safe
            // English default avoids turning browser UI locale into speech
            // recognition policy.
            const language = voiceApproval?.language || 'en';
            realtime?.setInputMuted(true);
            approvalMutedRealtimeMicRef.current = true;
            void realtime?.announceApproval('en')
              .then(async () => {
                await startRealtimeApprovalCapture(approval.id);
                // The mute exists only so the spoken-approval capture can own
                // the input. When no capture was installed there is nothing to
                // protect, so hand the microphone straight back. This is the
                // normal outcome in the chat HUD, which never supplies the
                // `voiceApproval` prop that capture is keyed on -- so every
                // approval there muted the user for the rest of the call.
                if (realtimeApprovalCaptureRef.current) return;
                approvalMutedRealtimeMicRef.current = false;
                if (!liveVoiceInputMutedRef.current) realtime?.setInputMuted(false);
              })
              .catch(() => {
                approvalMutedRealtimeMicRef.current = false;
                if (!liveVoiceInputMutedRef.current) realtime?.setInputMuted(false);
                setLiveVoicePartial('Voice approval is unavailable. Use the on-screen card.');
              });
            return;
          }
          if (event.type === 'error') {
            terminateRealtimeVoice(typeof event.error === 'string' ? event.error : `${realtimeTransportLabel} failed`);
            return;
          }
          if (event.type === 'closed') {
            terminateRealtimeVoice(null);
          }
        },
        onRealtimeEvent: (raw) => {
          if (!currentRun()) return;
          try {
            const event = JSON.parse(raw) as { type?: unknown;[key: string]: unknown };
            onRealtimeVoiceUiInputRef.current?.({ kind: 'raw', event });
            const type = typeof event.type === 'string' ? event.type : '';
            const item = event.item && typeof event.item === 'object'
              ? event.item as Record<string, unknown>
              : {};
            const turn = event.turn && typeof event.turn === 'object'
              ? event.turn as Record<string, unknown>
              : {};
            // A spoken request is the user's intent to continue: undo a DeskDive
            // pause from moving the mouse between turns (never a user-chosen stop).
            if (
              (type === 'input_audio_buffer.speech_started' || type === 'delegation.created'
                || (type === 'turn.done' && turn.role === 'user'))
              && diveVoiceComputerControl(voiceComputerControlRef.current, diveComputerRef.current)
            ) {
              void resumePausedDeskDive({ provider: voiceProvider ?? 'codex', sessionId });
            }
            if (type === 'input_audio_buffer.speech_started') {
              realtimeRawUserPartialChunksRef.current = [];
              realtimeNormalizedUserPartialChunksRef.current = [];
              setLiveVoicePartial('');
              setRealtimeState('capturing');
            } else if (type === 'input_transcript.added' && typeof item.text === 'string') {
              appendRealtimeUserPartial('raw', item.text as string);
              realtimeRecoveryLocaleRef.current = relayLocale(realtimeRawUserPartialChunksRef.current.join(''));
              setRealtimeState('capturing');
            } else if (type === 'delegation.created') {
              setRealtimeState('thinking');
            } else if (type === 'output_transcript.added') {
              setRealtimeState('speaking');
            } else if (type === 'turn.done' && turn.role === 'user') {
              if (typeof turn.transcript === 'string') {
                realtimeRecoveryLocaleRef.current = relayLocale(turn.transcript);
                realtimeRawUserPartialChunksRef.current = [];
                realtimeNormalizedUserPartialChunksRef.current = [];
                setLiveVoicePartial(turn.transcript);
              }
              setRealtimeState('thinking');
            } else if (type === 'turn.done' && turn.role === 'assistant') {
              setRealtimeState('armed');
            } else if (type === 'response.done') {
              setRealtimeState('armed');
            } else if (type.startsWith('response.')) {
              setRealtimeState('speaking');
            }
          } catch {
            // The data channel can carry backend diagnostics that are not JSON.
          }
        },
        onThreadStarted: (thread) => {
          // A draft can be adopted from the Stop response, after stopLiveVoice
          // has already cleared `liveVoiceRequestedRef` and bumped the
          // generation, so `currentRun()` is false by construction there. This
          // must not depend on the adoption refs below: they are written after
          // this guard, so on a first teardown adoption both are still null.
          // The source-key checks below are the real constraint, and the host
          // still verifies the canonical session reads before adopting it.
          const stoppedDraftRun = !liveVoiceRequestedRef.current
            && !!conversationKeyRef.current?.startsWith(`draft:${thread.provider}:`);
          if ((!currentRun() && !stoppedDraftRun) || thread.provider !== voiceExecutor) return;
          const sourceKey = conversationKeyRef.current;
          const isDraftAdoption = !existingSessionId
            && !!sourceKey?.startsWith(`draft:${thread.provider}:`);
          const isSubagentContinuation = !!existingSessionId
            && thread.provider === 'codex'
            && thread.continuationOf === existingSessionId
            && sourceKey === `${thread.provider}:local:${thread.slug}:${existingSessionId}`;
          if (!sourceKey || (!isDraftAdoption && !isSubagentContinuation)) return;
          const canonicalKey = `${thread.provider}:local:${thread.slug}:${thread.threadId}`;
          const previousVoiceOwner = liveVoiceOwnerConversationKeyRef.current;
          if (isDraftAdoption) {
            // Pre-arm canonical ownership before the async renderer callback
            // replaces the draft key. The conversation/focus effects can then
            // distinguish adoption from real navigation and keep WebRTC alive.
            realtimeVoiceConversationDraftKeyRef.current = sourceKey;
            realtimeVoiceConversationAdoptionKeyRef.current = canonicalKey;
            liveVoiceOwnerConversationKeyRef.current = canonicalKey;
          }
          const adoption = onRealtimeVoiceThreadStartedRef.current?.(thread);
          void Promise.resolve(adoption).then((accepted) => {
            const currentKey = conversationKeyRef.current;
            if (accepted === false || (currentKey !== sourceKey && currentKey !== canonicalKey)) {
              if (isDraftAdoption && liveVoiceOwnerConversationKeyRef.current === canonicalKey) {
                realtimeVoiceConversationDraftKeyRef.current = null;
                realtimeVoiceConversationAdoptionKeyRef.current = null;
                liveVoiceOwnerConversationKeyRef.current = previousVoiceOwner;
              }
              return;
            }
            if (isDraftAdoption) draftRealtimeSessionIdRef.current = thread.threadId;
            realtimeVoiceConversationDraftKeyRef.current = sourceKey;
            realtimeVoiceConversationAdoptionKeyRef.current = canonicalKey;
            liveVoiceOwnerConversationKeyRef.current = canonicalKey;
          });
        },
      });
      if (codexRealtimeCreateAbortRef.current === createAbort) {
        codexRealtimeCreateAbortRef.current = null;
      }
      clearConnectionTimers();
      if (!currentRun()) {
        await realtime.destroy();
        return;
      }
      codexRealtimeRef.current = realtime;
      voiceCallStarted(realtime.computerBackend);
      onRealtimeVoiceUiInputRef.current?.({ kind: 'call_identified', historyCallId: realtime.historyCallId });
      if (realtimeRecoveryNoticeRef.current) {
        realtimeRecoveryNoticeRef.current = false;
        void realtime.announceRecovery(realtimeRecoveryLocaleRef.current).catch(() => {});
      }
      realtime.setVoiceFilter(voiceFilterRef.current);
      const opening = liveVoiceOpeningRef.current;
      liveVoiceOpeningRef.current = null;
      // One user item: a separate developer append beforehand leaves the
      // speech model silent, while a user item starts its first response.
      if (opening) void realtime.appendText('user', `${opening.text}\n\n${opening.instruction}`).catch(() => { });
    } catch (error) {
      clearConnectionTimers();
      if (codexRealtimeCreateAbortRef.current === createAbort) {
        codexRealtimeCreateAbortRef.current = null;
      }
      if (realtime) await realtime.destroy();
      // Destroy may wait for a network Stop. A later conversation/generation
      // can start during that await, so only the run that still owns the UI may
      // emit its terminal overlay event.
      if (currentRun()) onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
      throw error;
    }
  };

  const startLiveVoice = async (reconnecting = false) => {
    if (
      !liveVoiceEnabled
      || !liveVoiceSupported
      || (!reconnecting && busy)
      || liveCaptureRef.current
      || codexRealtimeRef.current
      || codexRealtimeCreateAbortRef.current
      || claudeCall.startAbortRef.current
    ) return;
    const generation = reconnecting
      ? liveVoiceGenerationRef.current
      : liveVoiceGenerationRef.current + 1;
    if (!reconnecting || !localTtsLease.currentId) localTtsLease.begin();
    if (!reconnecting) {
      const callPersona = liveVoicePersonaOverrideRef.current ?? normalizeRealtimePersona(voicePersona);
      liveVoicePersonaOverrideRef.current = null;
      // A reconnect keeps the call's surface; a fresh call takes the request's.
      liveVoiceCallSurfaceRef.current = liveVoiceSurfaceOverrideRef.current;
      liveVoiceSurfaceOverrideRef.current = null;
      liveVoiceGenerationRef.current = generation;
      liveVoiceRequestedRef.current = true;
      liveVoiceCallPersonaRef.current = callPersona;
      setLiveVoiceCallPersona(callPersona);
      liveVoiceOwnerConversationKeyRef.current = conversationKeyRef.current ?? null;
      liveVoicePreferenceRef.current = voiceMode ?? DEFAULT_VOICE_MODE_PREFERENCE;
      liveVoiceReconnectAttemptsRef.current = 0;
      realtimeRecoveryNoticeRef.current = false;
      jarvisVoiceDismissedRef.current = false;
      liveVoiceInputMutedRef.current = false;
      liveVoiceOutputMutedRef.current = false;
      setLiveVoiceInputMuted(false);
      setLiveVoiceOutputMuted(false);
      voicePlayback.setOutputMuted(false);
      setLiveVoiceSetupRequested(true);
      // Construct and start the shared context synchronously from the button
      // click. Later post-response VAD rebuilds reuse it instead of creating a
      // new, non-user-activated AudioContext that Chromium may suspend.
      if (!liveAudioContextRef.current || liveAudioContextRef.current.state === 'closed') {
        liveAudioContextRef.current = new AudioContext({ latencyHint: 'interactive' });
        void liveAudioContextRef.current.resume();
      }
    }
    const currentRun = () => isRealtimeVoiceRunCurrent(
      liveVoiceRequestedRef.current,
      liveVoiceGenerationRef.current,
      generation,
      liveVoiceRunOwnsConversation(),
    );
    if (!currentRun()) return;
    setLiveVoiceError(null);
    setLiveVoiceFallbackNotice(null);
    setLiveVoiceFilterState('off');
    setLiveVoiceCommandCopied(false);
    setLiveVoicePartial('');
    setLiveVoiceState('arming');
    try {
      const nativeApi = window as unknown as {
        claudeSessions?: {
          ensureMicrophone?: () => Promise<'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'>;
          voice?: { getConnection?: () => Promise<VoiceBridgeConnection | null> };
        };
      };
      // Query Pocket alongside the microphone/STT bridge. A fresh install can
      // lack both runtimes; retaining this result lets the first error surface
      // both recovery actions together instead of serializing the discovery.
      const voiceCapabilityPromise = loadVoiceCapability({ warm: true })
        .then((capability) => {
          if (!currentRun()) return capability;
          liveVoiceCapabilityRef.current = capability;
          setLiveVoiceCapability(capability);
          return capability;
        })
        .catch(() => null);
      const status = await nativeApi.claudeSessions?.ensureMicrophone?.();
      if (!currentRun()) return;
      if (status && status !== 'granted' && status !== 'not-determined') throw new Error('Microphone permission denied');
      const audioContext = liveAudioContextRef.current;
      if (!audioContext || audioContext.state === 'closed') {
        throw new Error('Voice audio context is unavailable. Toggle Live voice to reopen it.');
      }
      const forced = forcedVoiceProviderRef.current;
      forcedVoiceProviderRef.current = null;
      // Settings or an MCP tool may have changed the default since the last call.
      const choice = await fetchVoiceProviderChoice(voiceProviderChoiceRef.current);
      if (!currentRun()) return;
      voiceProviderChoiceRef.current = choice;
      const providerOrder = forced
        ? [forced]
        : voiceProviderOrder(choice, voiceMode ?? DEFAULT_VOICE_MODE_PREFERENCE);
      const tryClaudeVoice = async (): Promise<string | null> => {
        try {
          onRealtimeVoiceUiInputRef.current?.({ kind: 'call_started' });
          const started = await claudeCall.start({
            provider: voiceExecutor,
            cwd: (voiceCwdRef.current || cwdText || '').trim(),
            inputMuted: liveVoiceInputMutedRef.current,
            outputMuted: liveVoiceOutputMutedRef.current,
          });
          if (!currentRun()) {
            claudeCall.stop();
          } else if (started) {
            localTtsLease.release();
            setActiveVoiceProvider('claude');
          }
          return null;
        } catch (error) {
          onRealtimeVoiceUiInputRef.current?.({ kind: 'call_stopped' });
          if ((error as { code?: unknown }).code === 'microphone_unavailable') throw error;
          return error instanceof Error ? error.message : 'Claude voice could not start.';
        }
      };
      if (providerOrder[0] === 'claude') {
        const failure = await tryClaudeVoice();
        if (!currentRun() || !failure) return;
        if (providerOrder.length === 1) throw new Error(failure);
        setLiveVoiceFallbackNotice(`${VOICE_PROVIDER_LABELS.claude} could not start: ${failure} Trying ${VOICE_PROVIDER_LABELS.codex} instead.`);
      }
      const claudeFallback = providerOrder[0] === 'codex' && providerOrder[1] === 'claude';
      const discoveredCapability = await voiceCapabilityPromise;
      let capability = discoveredCapability || await loadVoiceCapability({ warm: true });
      if (!currentRun()) return;
      liveVoiceCapabilityRef.current = capability;
      setLiveVoiceCapability(capability);
      if ((voiceMode === 'codex-realtime' || realtimeRecoveryNoticeRef.current) && capability.mode !== 'codex-realtime') {
        if (unsupportedFreshRealtimeDraft) {
          setLiveVoiceError({
            message: `${realtimeTransportLabel} needs an existing ${voiceExecutorLabel} session.`,
          });
          setLiveVoiceState('error');
          localTtsLease.release();
          return;
        }
        // Discovery is advisory and can fail transiently. Strict means the
        // authoritative start route should still be attempted, so it can
        // either connect or return the actual provider/account error.
        const rendererCwd = (voiceCwdRef.current || cwdText || '').trim();
        capability = {
          ...capability,
          mode: 'codex-realtime',
          stt: 'provider-native',
          tts: 'provider-native',
          ttsState: 'ready',
          duplex: true,
          ...(rendererCwd ? { workingDirectory: rendererCwd } : {}),
        };
        liveVoiceCapabilityRef.current = capability;
        setLiveVoiceCapability(capability);
      }
      if (capability.mode === 'codex-realtime') {
        try {
          await openCodexRealtimeVoice(capability, generation, claudeFallback);
          if (currentRun()) setActiveVoiceProvider('codex');
          return;
        } catch (error) {
          if (!currentRun()) return;
          const message = error instanceof Error ? error.message : `Could not start ${realtimeTransportLabel}.`;
          const code = error && typeof error === 'object' && 'code' in error
            && typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : '';
          const mustStayRealtime = code === 'session_busy'
            || code === 'microphone_unavailable'
            || code === 'executor_session_missing'
            || code === 'executor_cwd_mismatch'
            || code === 'cli_update_in_progress';
          if (code === 'session_busy' && liveVoiceBusyRetryAttemptsRef.current < 15) {
            const attempt = ++liveVoiceBusyRetryAttemptsRef.current;
            setLiveVoiceError({ message: `The current session is busy. Waiting for it to finish… (${attempt}/15)` });
            setLiveVoiceState('arming');
            liveVoiceBusyRetryTimerRef.current = window.setTimeout(() => {
              liveVoiceBusyRetryTimerRef.current = null;
              if (currentRun()) void startLiveVoice(true);
            }, 2_000);
            return;
          }
          if (claudeFallback && !mustStayRealtime && !realtimeRecoveryNoticeRef.current) {
            const failure = await tryClaudeVoice();
            if (!currentRun()) return;
            if (!failure) {
              setLiveVoiceFallbackNotice(`${realtimeTransportLabel} could not start: ${message}. Using ${VOICE_PROVIDER_LABELS.claude} instead.`);
              return;
            }
          }
          if (voiceMode === 'codex-realtime' || mustStayRealtime || realtimeRecoveryNoticeRef.current) {
            // An explicit user choice must not be silently replaced by Pocket.
            // Keep the error visible so access/entitlement failures are
            // actionable; the user can opt back into Local or Auto themselves.
            setLiveVoiceError({
              message: `${realtimeTransportLabel} could not start: ${message}. Stop and retry when the session is available.`,
            });
            setLiveVoiceState('error');
            localTtsLease.release();
            return;
          }
          console.warn(`${realtimeTransportLabel} unavailable, falling back to local voice`, {
            code,
            name: error instanceof Error ? error.name : typeof error,
            message,
          });
          capability = await loadVoiceCapability({ forceLocal: true, warm: true }).catch(() => ({
            ...capability,
            mode: 'stt-tts' as const,
            stt: 'local-whisper' as const,
            tts: 'none' as const,
            ttsState: 'unavailable' as const,
            duplex: false,
          }));
          liveVoiceCapabilityRef.current = capability;
          setLiveVoiceCapability(capability);
          setLiveVoiceFallbackNotice(`${realtimeTransportLabel} could not start: ${message}. Using local voice instead.`);
        }
      } else if (claudeFallback && !(await tryClaudeVoice())) {
        // Without a Codex sign-in the picker explains it; this is not a failure.
        if (currentRun() && capability.realtimeReason !== 'codex_not_signed_in') {
          setLiveVoiceFallbackNotice(`${realtimeTransportLabel} is unavailable. Using ${VOICE_PROVIDER_LABELS.claude} instead.`);
        }
        return;
      } else if (voiceMode === 'auto') {
        // Discovery/auth failure already selected the safe local path. Make
        // that automatic fallback visible instead of making Pocket look like
        // the primary transport.
        setLiveVoiceFallbackNotice(unsupportedFreshRealtimeDraft
          ? `${realtimeTransportLabel} needs an existing ${voiceExecutorLabel} session; using local voice for this draft.`
          : `${realtimeTransportLabel} is temporarily unavailable; using local voice instead.`);
      }
      const connection = await nativeApi.claudeSessions?.voice?.getConnection?.();
      if (!currentRun()) return;
      if (!connection?.url || !connection.token) {
        throw new Error('Continuous voice is available in the Cortex desktop app only.');
      }
      if (connection.status?.state === 'unavailable') {
        setLiveVoiceState('error');
        setLiveVoiceError(failureFromVoiceStatus(connection.status));
        localTtsLease.release();
        return;
      }
      if (connection.status?.state === 'installing') {
        // The user may have opened another conversation while the original
        // installer continued. Reattach to that single job and its progress.
        void installLiveVoice();
        localTtsLease.release();
        return;
      }
      voicePlayback.configure({
        tts: playbackProviderForVoiceCapability(capability),
        duplex: capability.duplex,
        audioContext,
        voiceFilter: voiceFilterRef.current,
      });
      let capture: RealtimeVoiceCapture;
      capture = await RealtimeVoiceCapture.create(connection, {
        onMessage: (message) => {
          if (!currentRun()) return;
          if (message.t === 'ready') {
            setLiveVoiceState('armed');
            const opening = liveVoiceOpeningRef.current;
            liveVoiceOpeningRef.current = null;
            if (opening) void beginLiveVoiceTurn(capture, opening.localText, 'vi', 1, liveVoiceEpochRef.current);
          } else if (message.t === 'partial') {
            setLiveVoicePartial(message.text);
          } else if (message.t === 'final') {
            const finalEpoch = liveVoicePendingFinalEpochRef.current;
            if (finalEpoch === liveVoiceEpochRef.current) {
              ensureTurnMetrics();
              markVoiceMetric('t2');
              void beginLiveVoiceTurn(
                capture,
                message.text,
                normalizeVoiceLanguage(message.language),
                message.confidence,
                finalEpoch,
              );
            }
          } else if (message.t === 'error') {
            setLiveVoiceError({ message: message.message });
            setLiveVoiceState('error');
            if (message.recoverable) scheduleLiveVoiceReconnect();
          }
        },
        onSpeechStart: (continuing) => {
          if (!currentRun()) return;
          if (liveVoiceInputMutedRef.current) {
            void capture.pause();
            return;
          }
          if (liveTurnInFlightRef.current) {
            if (liveVoiceCapabilityRef.current?.duplex && voicePlayback.isDuplex()) {
              markVoiceMetric('b0');
              capture.bargeIn();
              interruptedHeardPrefixRef.current = voicePlayback.consumeHeardPrefix();
              voicePlayback.cancel();
              markVoiceMetric('b1');
              onStopRef.current?.();
              liveTurnInFlightRef.current = false;
              liveTurnEpochRef.current = 0;
            } else {
              void capture.pause();
              setLiveVoiceState('thinking');
              return;
            }
          } else if (!continuing) {
            beginTurnMetrics();
          }
          if (!continuing) {
            liveVoiceEpochRef.current += 1;
            setLiveVoicePartial('');
          }
          setLiveVoiceState('capturing');
        },
        onSpeechEnd: () => {
          if (!currentRun()) return;
          if (liveVoiceInputMutedRef.current) {
            setLiveVoicePartial('');
            setLiveVoiceState('armed');
            return;
          }
          liveVoicePendingFinalEpochRef.current = liveVoiceEpochRef.current;
          setLiveVoiceState('finalizing');
        },
        onMisfire: () => {
          if (!currentRun()) return;
          setLiveVoicePartial('');
          setLiveVoiceState('armed');
        },
        getEndpointExtraDelay: () => {
          // MicVAD has already observed 250 ms of silence. Preserve one short
          // continuation window so a speaker can pause to think and resume
          // without the newer VAD segment superseding the first transcript.
          return VOICE_CONTINUATION_GRACE_MS;
        },
      }, audioContext);
      if (!currentRun()) {
        await capture.destroy();
        return;
      }
      liveCaptureRef.current = capture;
      if (liveVoiceInputMutedRef.current) await capture.pause();
      liveVoiceReconnectAttemptsRef.current = 0;
      setLiveVoiceState('armed');
      // TTS is an output enhancement, not a prerequisite for Whisper input.
      // Keep listening with text-only replies while a just-installed/cold
      // Pocket daemon becomes ready, then switch future replies to PCM without
      // making the user restart Live voice.
      if (capability.tts !== 'pcm') scheduleVoiceCapabilityRefresh();
    } catch (error) {
      if (!currentRun()) return;
      setLiveVoiceState('error');
      setLiveVoiceError({ message: error instanceof Error ? error.message : 'Could not start continuous voice' });
      if (!reconnecting) localTtsLease.release();
      if (reconnecting) scheduleLiveVoiceReconnect();
    }
  };

  const rearmLiveVoiceCapture = async (capture: RealtimeVoiceCapture) => {
    if (
      liveCaptureRef.current !== capture
      || !liveVoiceRequestedRef.current
      || !liveVoiceRunOwnsConversation()
    ) return;
    // A paused MicVAD graph can report ready but stop delivering frames on its
    // second turn. Rebuild the VAD and bridge, but keep the AudioContext that
    // was created by the user's original button press. Creating a replacement
    // context here would happen outside a user gesture and Chromium may suspend
    // it, reproducing the same false "Voice ready" state.
    liveCaptureRef.current = null;
    setLiveVoicePartial('');
    setLiveVoiceState('arming');
    try {
      await capture.destroy();
      if (!liveVoiceRequestedRef.current || liveCaptureRef.current || !liveVoiceRunOwnsConversation()) return;
      await startLiveVoice(true);
    } catch (error) {
      if (!liveVoiceRequestedRef.current || !liveVoiceRunOwnsConversation()) return;
      setLiveVoiceState('error');
      setLiveVoiceError({
        message: error instanceof Error ? error.message : 'Could not reopen the microphone',
      });
    }
  };

  latestStartLiveVoiceRef.current = startLiveVoice;

  const toggleLiveVoiceInputMuted = () => {
    const muted = !liveVoiceInputMutedRef.current;
    liveVoiceInputMutedRef.current = muted;
    setLiveVoiceInputMuted(muted);
    codexRealtimeRef.current?.setInputMuted(muted);
    claudeCall.clientRef.current?.setInputMuted(muted);
    const capture = liveCaptureRef.current;
    if (!capture) return;
    if (muted) {
      void capture.pause().catch(() => { });
      if (
        liveVoiceStateRef.current === 'capturing'
        || liveVoiceStateRef.current === 'finalizing'
        || liveVoiceStateRef.current === 'awaiting_approval'
      ) {
        setLiveVoicePartial('');
        setLiveVoiceState('armed');
      }
      return;
    }
    const duplexListening = liveVoiceCapabilityRef.current?.duplex === true && voicePlayback.isDuplex();
    if (!liveTurnInFlightRef.current || duplexListening) {
      void capture.resume().catch(() => {
        if (!liveVoiceRequestedRef.current) return;
        setLiveVoiceError({ message: 'Could not unmute the microphone.' });
      });
    }
  };

  const toggleLiveVoiceOutputMuted = () => {
    const muted = !liveVoiceOutputMutedRef.current;
    liveVoiceOutputMutedRef.current = muted;
    setLiveVoiceOutputMuted(muted);
    codexRealtimeRef.current?.setOutputMuted(muted);
    claudeCall.clientRef.current?.setOutputMuted(muted);
    voicePlayback.setOutputMuted(muted);
  };

  // Restarts the call with the new default; running chat work is left alone.
  useVoiceDefaultSwitch(activeVoiceProvider !== null, voiceProviderChoiceRef, (choice) => {
    voiceProviderChoiceRef.current = choice;
    void stopLiveVoice({ preserveComposerSelection: true, keepExecutorTurn: true }).then(() => {
      setJarvisVoiceOpen(true);
      return latestStartLiveVoiceRef.current?.();
    });
  });

  const closeJarvisVoice = () => {
    jarvisVoiceDismissedRef.current = true;
    setJarvisVoiceOpen(false);
  };

  useLiveVoiceRequest(liveVoiceRequest, liveVoiceEnabled === true, (request) => {
    if (request.kind === 'append') {
      const realtime = codexRealtimeRef.current;
      if (realtime) void realtime.appendText('user', request.text).catch(() => { });
      else if (liveCaptureRef.current) void beginLiveVoiceTurn(liveCaptureRef.current, request.text, 'vi', 1, liveVoiceEpochRef.current);
      return;
    }
    liveVoicePersonaOverrideRef.current = request.persona;
    liveVoiceSurfaceOverrideRef.current = request.surface ?? null;
    liveVoiceOpeningRef.current = {
      instruction: request.openingInstruction,
      text: request.openingText,
      localText: request.localOpeningText,
    };
    void startLiveVoice();
    // startLiveVoice's guards run synchronously; a refused start must not
    // leave the opening behind for the user's next manual call.
    if (!liveVoiceRequestedRef.current) {
      liveVoicePersonaOverrideRef.current = null;
      liveVoiceSurfaceOverrideRef.current = null;
      liveVoiceOpeningRef.current = null;
    }
  });

  const toggleLiveVoice = () => {
    // An error is recoverable: setup may have completed since the last click.
    // Retrying must start a fresh bridge/microphone preflight, not merely clear
    // the visible error and force the user to press the same button twice.
    if (liveCaptureRef.current || codexRealtimeRef.current || (liveVoiceState !== 'idle' && liveVoiceState !== 'error')) {
      // While voice is live the button toggles which surface owns the composer.
      // Voice keeps listening either way — only Stop ends the session.
      if (jarvisVoiceOpen) {
        closeJarvisVoice();
      } else {
        jarvisVoiceDismissedRef.current = false;
        setJarvisVoiceOpen(true);
      }
      return;
    }
    if (voiceComputerSaving) return;
    promptForComputerPermissions();
    void startLiveVoice();
  };

  // Dedicated Dive entry: persist computer control for future calls AND force
  // it for the initial request before React renders the confirmed setting.
  // A missing plan blocks silently; a missing macOS grant turns the click
  // into a permission request (opens the exact Settings pane), and a missing
  // driver turns it into an install request. The voice turn only starts on
  // the same click once driver provisioning and the fresh probe complete.
  const startDiveVoice = () => {
    // Real Skydive installed: launch it instead of Cortex's own voice call.
    // Skydive owns its voice, permissions and computer-use session.
    const skydive = (window as unknown as { claudeSessions?: { skydive?: {
      status: () => Promise<{ installed?: boolean }>;
      launch: () => Promise<{ ok: boolean }>;
    } } }).claudeSessions?.skydive;
    if (skydive) {
      void skydive.status().then((status) => {
        if (status?.installed) return skydive.launch();
        return null;
      }).then((result) => {
        if (result === null) startDiveVoiceLegacy();
      }).catch(() => startDiveVoiceLegacy());
      return;
    }
    startDiveVoiceLegacy();
  };

  const startDiveVoiceLegacy = async () => {
    if (voiceComputerSaving || diveAccessBusy || diveBlockedReason === 'plan') return;
    const owner = conversationKeyRef.current;
    const generation = liveVoiceGenerationRef.current;
    const current = () => owner === conversationKeyRef.current && generation === liveVoiceGenerationRef.current;
    if (diveBlockedReason && (!onRequestDiveAccess || await onRequestDiveAccess())) return;
    if (!current()) return;
    if (!voiceComputerControl && !await onEnableComputerControlForVoice?.()) return;
    if (!current()) return;
    diveComputerRef.current = true;
    toggleLiveVoice();
  };

  // Dive is an item of the app's View menu; the workspace composer answers it.
  const diveFromMenu = useRef<() => boolean>(() => false);
  diveFromMenu.current = () => {
    if (!liveVoiceEnabled || !liveVoiceSupported) return false;
    if (liveVoiceInstalling || localVoiceRepairStarting
      || ((liveVoiceState === 'idle' || liveVoiceState === 'error') && (busy || voiceBusy))) return true;
    if (diveBlockedReason === 'plan') { window.alert(t('diveRequiresPro')); return true; }
    startDiveVoice();
    return true;
  };
  useEffect(() => {
    if (surface !== 'workspace') return undefined;
    return answerDive(() => diveFromMenu.current());
  }, [surface, conversationKey, liveVoiceEnabled, liveVoiceSupported]);

  const changePermissionMode = async (next: PermissionMode, resetPermissions = false) => {
    const result = await onPermissionModeChange?.(next, { resetPermissions });
    if (!result?.restartRequired || !codexRealtimeRef.current) return;
    const restart = window.confirm(
      t('restartVoicePermissions'),
    );
    if (!restart) return;
    await stopLiveVoice({ preserveComposerSelection: true });
    liveVoiceRequestedRef.current = true;
    await startLiveVoice(true);
  };

  const stopJarvisVoice = () => {
    setLiveVoiceSetupRequested(false);
    setJarvisVoiceOpen(false);
    void stopLiveVoice();
  };

  const liveCallActive = liveVoiceState !== 'idle' && liveVoiceState !== 'error';

  useYieldToJarvisLive(liveCallActive, stopJarvisVoice);
  useJarvisVoiceResume({
    // A new chat has no id yet, so it is addressed by its provider.
    sessionId: voiceSessionId?.trim() || `draft:${voiceExecutor}`,
    ready: liveVoiceEnabled && liveVoiceSupported && !busy && !liveCallActive,
    startVoice: () => startLiveVoice(),
    client: () => codexRealtimeRef.current,
  });

  // Escape returns to the text box without ending the voice session. Scoped to
  // when the stage is showing so it cannot swallow Escape from other surfaces.
  useEffect(() => {
    if (!jarvisVoiceOpen) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeJarvisVoice();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jarvisVoiceOpen]);

  // Shows an autocomplete hint while the composer's entire content is still
  // just "/" plus a partial command word (no space yet) — matches Claude
  // Code's own /command hint. Dismissed with Escape or by typing past it, and
  // re-armed once the user is back to typing a bare "/word".
  // Allow hyphens/digits so skill names like `skill-creator` keep the menu open
  // (a bare `[a-zA-Z]` class dropped it the moment the user typed `-`).
  const slashTyped = slashCommandsEnabled
    ? /^\/([a-zA-Z0-9-]*)$/.exec(text)?.[1] ?? null
    : null;
  // A leading `/command` token (followed by a space or end-of-text), colored via
  // the highlight overlay behind the textarea. Unlike slashTyped, this stays set
  // once the user types past the command into its arguments.
  const leadingCommand = slashCommandsEnabled
    ? /^\/[a-zA-Z0-9-]+(?=\s|$)/.exec(text)?.[0] ?? null
    : null;
  // Commands first, then discovered skills. Typing `/` (empty query) lists
  // everything; otherwise substring-match on the name, ranking prefix hits above
  // mid-word hits so `/skill` still surfaces `skill-creator` before `run-skill…`.
  const menuEntries = useMemo<MenuEntry[]>(
    () => {
      if (!slashCommandsEnabled) return [];
      const availableCommands = SLASH_COMMANDS.filter((entry) => {
        if (submitMode === 'steer' && entry.action) return false;
        if (entry.action === 'open-mcp') return !!onOpenMcp;
        if (entry.action === 'open-plugin') return !!onOpenPlugin;
        return true;
      });
      return [
        ...availableCommands,
        ...(provider ? BUILTIN_COMMANDS[provider] : []),
        ...(skills ?? []).map<MenuEntry>((s) => ({
          name: s.name,
          description: s.shortDescription || s.description,
          kind: 'skill',
          source: s.source,
        })),
      ];
    },
    [onOpenMcp, onOpenPlugin, provider, skills, slashCommandsEnabled, submitMode],
  );
  const slashSuggestions = useMemo(() => {
    if (slashTyped === null) return [];
    const query = slashTyped.toLowerCase();
    return menuEntries
      .filter((e) => e.name.toLowerCase().includes(query))
      .sort((a, b) => matchRank(a.name, query) - matchRank(b.name, query));
  }, [slashTyped, menuEntries]);
  const showSlashMenu = !slashMenuDismissed && slashSuggestions.length > 0;
  const activeSlashIndex = Math.min(slashActiveIndex, slashSuggestions.length - 1);

  // Re-scan for skills each time the menu opens (null → typing), so a skill the
  // user just created in the CLI shows up without reloading the app. Guarded by
  // the transition ref so it fires once per open, not on every keystroke.
  const slashMenuOpenRef = useRef(false);
  useEffect(() => {
    const open = slashTyped !== null;
    if (open && !slashMenuOpenRef.current) onRefreshSkills?.();
    slashMenuOpenRef.current = open;
  }, [slashTyped, onRefreshSkills]);

  useEffect(() => {
    if (slashTyped !== null) setSlashMenuDismissed(false);
    setSlashActiveIndex(0);
  }, [slashTyped]);

  useLayoutEffect(() => {
    if (!showSlashMenu) return;
    slashItemRefs.current.length = slashSuggestions.length;
    slashItemRefs.current[activeSlashIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeSlashIndex, showSlashMenu, slashSuggestions.length]);

  const mentionRange = slashCommandsEnabled && mentionUserActivated && !textDisabled
    ? findMentionQuery(text, caret)
    : null;
  const mentionQuery = mentionRange?.query ?? null;
  const mentionFetchKey = mentionQuery !== null && composerCwd
    ? `${composerCwd}\0${mentionQuery}`
    : null;
  const mentionTokenKey = mentionRange
    ? `${composerCwd}\0${mentionRange.start}\0${mentionRange.end}\0${mentionRange.query}`
    : null;

  useEffect(() => {
    if (mentionTokenKey) setMentionDismissed(false);
    setMentionActiveIndex(0);
  }, [mentionTokenKey]);

  useEffect(() => {
    if (!mentionFetchKey || mentionQuery === null || mentionDismissed) {
      mentionRequestSeqRef.current += 1;
      setMentionLoading(false);
      if (!mentionFetchKey) {
        setMentionEntries([]);
        setMentionError(null);
        setMentionWarning(null);
        setMentionTruncated(false);
        setMentionLoadedKey(null);
      }
      return;
    }

    const requestSeq = ++mentionRequestSeqRef.current;
    let controller: AbortController | null = null;
    setMentionEntries([]);
    setMentionError(null);
    setMentionWarning(null);
    setMentionTruncated(false);
    setMentionLoadedKey(null);
    setMentionLoading(true);

    const timer = window.setTimeout(async () => {
      controller = new AbortController();
      try {
        const params = new URLSearchParams({
          cwd: composerCwd,
          q: mentionQuery,
          limit: '200',
        });
        const response = await fetch(`/api/project-files?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = await response.json() as {
          entries?: unknown;
          truncated?: unknown;
          warning?: unknown;
          error?: unknown;
        };
        if (requestSeq !== mentionRequestSeqRef.current) return;
        if (!response.ok) {
          setMentionError({ code: 'unknown' });
          setMentionLoadedKey(mentionFetchKey);
          return;
        }
        if (payload.error && typeof payload.error === 'object') {
          const error = payload.error as { code?: unknown; path?: unknown };
          const code = error.code;
          setMentionError({
            code: code === 'permission_denied' || code === 'not_found' || code === 'not_a_directory' || code === 'timeout'
              ? code
              : 'unknown',
            ...(typeof error.path === 'string' ? { path: error.path } : {}),
          });
          setMentionLoadedKey(mentionFetchKey);
          return;
        }
        const entries = Array.isArray(payload.entries)
          ? payload.entries.filter((entry): entry is MentionEntry => (
            !!entry
            && typeof entry === 'object'
            && typeof (entry as MentionEntry).path === 'string'
            && ((entry as MentionEntry).kind === 'file' || (entry as MentionEntry).kind === 'dir')
          ))
          : [];
        const warning = payload.warning && typeof payload.warning === 'object'
          ? payload.warning as { code?: unknown; skipped?: unknown }
          : null;
        setMentionEntries(entries);
        setMentionTruncated(payload.truncated === true);
        setMentionWarning(
          warning?.code === 'partial' && Number.isFinite(Number(warning.skipped))
            ? { code: 'partial', skipped: Math.max(0, Math.trunc(Number(warning.skipped))) }
            : null,
        );
        setMentionLoadedKey(mentionFetchKey);
      } catch (error) {
        if (controller?.signal.aborted || requestSeq !== mentionRequestSeqRef.current) return;
        setMentionError({ code: 'unknown' });
        setMentionLoadedKey(mentionFetchKey);
      } finally {
        if (requestSeq === mentionRequestSeqRef.current) setMentionLoading(false);
      }
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [composerCwd, mentionDismissed, mentionFetchKey, mentionQuery]);

  const showMentionCwdPrompt = !!mentionRange && !composerCwd && !!onCwdChange;
  const showMentionMenu = !!mentionRange
    && !mentionDismissed
    && !showSlashMenu
    && (showMentionCwdPrompt || mentionLoading || mentionLoadedKey === mentionFetchKey);
  const activeMentionIndex = mentionEntries.length > 0
    ? Math.min(mentionActiveIndex, mentionEntries.length - 1)
    : -1;

  useLayoutEffect(() => {
    if (!showMentionMenu || activeMentionIndex < 0) return;
    mentionItemRefs.current.length = mentionEntries.length;
    mentionItemRefs.current[activeMentionIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeMentionIndex, mentionEntries.length, showMentionMenu]);

  const acceptMentionSuggestion = (entry: MentionEntry) => {
    const currentRange = findMentionQuery(text, caret);
    if (!currentRange) return;
    const next = applyMention(text, currentRange, entry);
    setText(next.text);
    setCaret(next.caret);
    setMentionActiveIndex(0);
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.setSelectionRange(next.caret, next.caret);
      textarea.focus();
      autoResize();
    });
  };

  const openMentionPermissionSettings = () => {
    void window.claudeSessions?.openFilesAndFoldersSettings?.().catch(() => undefined);
  };

  const openManager = (view: 'mcp' | 'plugins') => {
    // UI commands (e.g. `/mcp`) open a Cortex panel and are never sent to the
    // CLI. Blur (don't refocus) the textarea so keystrokes and Enter go to the
    // modal, not leak into the composer behind it and trigger a stray send.
    flushSync(() => {
      setText('');
      setCaret(0);
      setSlashMenuDismissed(true);
      setSlashActiveIndex(0);
    });
    if (textareaRef.current) {
      textareaRef.current.value = '';
      textareaRef.current.style.height = 'auto';
      textareaRef.current.blur();
    }
    if (view === 'plugins') onOpenPlugin?.();
    else onOpenMcp?.();
  };

  const acceptSlashSuggestion = (entry: MenuEntry) => {
    slashCommandConsumedUntilRef.current = Date.now() + 500;
    if (entry.action === 'open-mcp') {
      openManager('mcp');
      return;
    }
    if (entry.action === 'open-plugin') {
      openManager('plugins');
      return;
    }
    const nextText = `/${entry.name} `;
    setText(nextText);
    setCaret(nextText.length);
    setSlashMenuDismissed(true);
    requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(nextText.length, nextText.length);
      textareaRef.current?.focus();
    });
  };

  const send = () => {
    if (Date.now() < slashCommandConsumedUntilRef.current) {
      return;
    }
    if (showSlashMenu && slashSuggestions[activeSlashIndex]) {
      acceptSlashSuggestion(slashSuggestions[activeSlashIndex]);
      return;
    }
    if (textDisabled) return;
    void submitDraft(text);
  };

  const submitDraft = async (draft: string, origin: 'enter' | 'voice' = 'enter') => {
    const trimmed = draft.trim();
    if (submissionBusy || replyComposer.busy || transitionLocked || disabled || (!trimmed && files.length === 0 && !replyComposer.staged.length)) return;
    if (submitMode === 'steer' && files.length > 0) {
      setUploadError('Attachments cannot be added while steering a response.');
      return;
    }
    if (slashCommandsEnabled && onOpenMcp && /^\/mcp$/i.test(trimmed) && files.length === 0) {
      openManager('mcp');
      return;
    }
    if (slashCommandsEnabled && onOpenPlugin && /^\/plugin$/i.test(trimmed) && files.length === 0) {
      openManager('plugins');
      return;
    }
    // Record where the pointer is for pointer_context before the turn starts.
    // Coordinates only; never awaited, so it cannot delay or block the send.
    if (pointerContextActive && submitMode === 'send') {
      void recordPointerMark(origin, document.getElementById('chat-input')).then((recorded) => {
        if (!recorded) return;
        setPointerMarked(true);
        if (pointerMarkTimerRef.current !== null) window.clearTimeout(pointerMarkTimerRef.current);
        pointerMarkTimerRef.current = window.setTimeout(() => {
          pointerMarkTimerRef.current = null;
          setPointerMarked(false);
        }, 4000);
      });
    }
    onSendStart?.();
    setJustSubmitted(true);
    window.setTimeout(() => setJustSubmitted(false), 260);
    const submissionId = crypto.randomUUID();
    const submittedConversationKey = conversationKeyRef.current;
    setSubmission({ id: submissionId, mode: submitMode });
    setUploadError(null);
    setBusyNotice(null);
    setHeldNotice(null);
    setVoiceError(null);
    const submittedFiles = files;
    const submittedReplies = replyComposer.take();
    const submittedText = formatStagedReplies(submittedReplies, trimmed);

    // The optimistic bubble now owns the submitted content, so release the
    // composer immediately instead of leaving a disabled duplicate visible
    // until the assistant finishes responding.
    if (submitMode === 'send') {
      setText('');
      setCaret(0);
      setFiles([]);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }

    // onSend uploads (when files are present) then posts; it throws if the
    // upload fails, so restore the submitted draft for a retry.
    try {
      await onSend(submittedText, submittedFiles.length ? submittedFiles.map((f) => f.file) : undefined);
      replyComposer.release(submittedConversationKey ?? '', submittedReplies.length);
    } catch (e) {
      replyComposer.restore(submittedConversationKey ?? '', submittedReplies);
      // The same ChatInput instance survives main-chat navigation. A late
      // upload/send failure from the previous owner must not restore its draft
      // or files into the conversation that replaced it.
      if (conversationKeyRef.current === submittedConversationKey) {
        const held = sessionHeldElsewhere(e);
        if (held) setHeldNotice(held);
        // A full disk is not retried by the AI: keep the draft, say so plainly, escalate the banner.
        else if (isDiskFullError(e)) { setBusyNotice(tDisk('sendFailed')); diskStore.reportDiskFull(); }
        // Only the user can grant macOS folder access: keep the draft, point at the banner.
        else if (isFolderAccessDeniedError(e)) {
          setBusyNotice(tFolderAccess('sendFailed', { app: ACTIVE_PRODUCT_PROFILE.productName }));
          requestFolderAccessRecheck();
        }
        else if (isSessionBusyRejection(e)) setBusyNotice(e instanceof Error ? e.message : 'This chat is busy. Send it again in a moment.');
        // Stop before delivery just gives the draft back, without an error.
        else if (!isSendStoppedBeforeDelivery(e)) setUploadError(e instanceof Error ? e.message : 'Could not send');
        if (submitMode === 'send') {
          setText(trimmed);
          setCaret(trimmed.length);
          setFiles(submittedFiles);
        }
        requestAnimationFrame(autoResize);
      }
      setSubmission((current) => current?.id === submissionId ? null : current);
      return;
    }

    if (submitMode === 'steer') {
      setText((current) => current.trim() === trimmed ? '' : current);
      requestAnimationFrame(autoResize);
    }
    submittedFiles.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    setSubmission((current) => current?.id === submissionId ? null : current);
    textareaRef.current?.focus();
  };

  const visibleSuggestion = promptSuggestion.suggestion
    && !text && files.length === 0 && !textDisabled && submitMode === 'send'
    && !showSlashMenu && !showMentionMenu && !replyComposer.staged.length
    ? promptSuggestion.suggestion
    : null;
  const acceptSuggestion = () => {
    if (!visibleSuggestion) return;
    promptSuggestion.dismiss();
    setText(visibleSuggestion);
    setCaret(visibleSuggestion.length);
    requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(visibleSuggestion.length, visibleSuggestion.length);
      textareaRef.current?.focus();
      autoResize();
    });
  };

  // Only offered on the full Jarvis stage, never in the text composer.
  const computerNudge = onEnableComputerControlForVoice && shouldShowComputerVoiceNudge({
    voiceActive: liveVoiceState !== 'idle' && liveVoiceState !== 'error',
    computerControlOn: voiceComputerControl,
    canEnable: true,
  }) ? <ComposerComputerNudge saving={voiceComputerSaving} onEnable={() => void onEnableComputerControlForVoice()} /> : null;

  return (
    <div id="chat-input" data-toast-avoid="">
      {composerNotice}
      <PointerMarkNotice visible={pointerMarked} />
      <StagedReplyStrip replies={replyComposer.staged} onRemove={replyComposer.remove} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        disabled={attachmentsDisabled}
        style={{ display: 'none' }}
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = ''; // allow re-picking the same file
        }}
      />

      <div
        className={`composer-shell${justSubmitted ? ' just-submitted' : ''}${voiceMorph !== 'text' ? ' voice-active' : ''}${fileDragActive ? ' file-drag-active' : ''}`}
        onDragEnter={onFileDragEnter}
        onDragOver={onFileDragOver}
        onDragLeave={onFileDragLeave}
        onDrop={onFileDrop}
      >
        {fileDragActive && (
          <div className="composer-file-drop-hint" role="status" aria-live="polite">
            <Paperclip size={19} strokeWidth={2.2} aria-hidden="true" />
            <span>{t('dropFilesToAttach')}</span>
          </div>
        )}
        {browserContext && browserContext.count > 0 && (
          <div className="browser-composer-context">
            <div className="browser-composer-copy">
              <span className="browser-composer-kicker">
                {browserContext.count === 1 ? 'Browser selection attached' : `${browserContext.count} browser selections attached`}
              </span>
              <span className="browser-composer-label">{browserContext.label}</span>
              {browserContext.detail && <span className="browser-composer-detail">{browserContext.detail}</span>}
            </div>
            {browserContext.onClear && (
              <button
                type="button"
                className="browser-composer-clear"
                onClick={browserContext.onClear}
                disabled={busy || attachmentsDisabled}
              >
                {t('clear')}
              </button>
            )}
          </div>
        )}
        {computerMacroContext && computerMacroContext.count > 0 && (
          <div className="browser-composer-context macro-composer-context">
            <div className="browser-composer-copy">
              <span className="browser-composer-kicker">{t('computerMacroAttached')}</span>
              <span className="browser-composer-label">{computerMacroContext.label}</span>
              {computerMacroContext.detail && <span className="browser-composer-detail">{computerMacroContext.detail}</span>}
            </div>
            {computerMacroContext.onClear && (
              <button
                type="button"
                className="browser-composer-clear"
                onClick={computerMacroContext.onClear}
                disabled={busy}
              >
                {t('clear')}
              </button>
            )}
          </div>
        )}
        {files.length > 0 && (
          <div className="attachment-chips">
            {files.map((f) => (
              <div key={f.id} className="attachment-chip" title={f.file.name}>
                {f.isImage && f.previewUrl ? (
                  <img src={f.previewUrl} alt={f.file.name} className="attachment-thumb" />
                ) : (
                  <FileText className="attachment-icon" size={18} strokeWidth={2.1} aria-hidden="true" />
                )}
                <span className="attachment-name">{f.file.name}</span>
                <button
                  type="button"
                  className="attachment-remove"
                  onClick={() => removeFile(f.id)}
                  disabled={busy || attachmentsDisabled}
                  aria-label={ui('removeValue', { value: f.file.name })}
                >
                  <X size={12} strokeWidth={2.4} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
        {uploadError && <div className="attachment-error">{uploadError}</div>}
        {heldNotice && (
          <ComposerHeldNotice
            kind={heldNotice}
            retryDisabled={submissionBusy || disabled || textDisabled}
            onRetry={() => void submitDraft(text)}
            onFork={onForkChat}
          />
        )}
        {busyNotice && !heldNotice && (
          <ComposerSendNotice
            message={busyNotice}
            retryDisabled={submissionBusy || disabled || textDisabled}
            onRetry={() => void submitDraft(text)}
            onDismiss={() => setBusyNotice(null)}
          />
        )}
        {steeringError && <div className="attachment-error">{steeringError}</div>}
        <div className="steering-status" aria-live="polite">
          {submitMode === 'steer' && steeringState !== 'idle'
            ? steeringState === 'awaiting_approval'
              ? 'Answer the permission card first. Your message sends right after.'
              : steeringState === 'queued' ? 'Steer queued…' : 'Steering response…'
            : ''}
        </div>
        {voiceError && <div className="attachment-error">{voiceError}</div>}
        {showSlashMenu && (
          <div className="slash-menu" role="listbox">
            {slashSuggestions.map((cmd, i) => (
              <button
                ref={(el) => { slashItemRefs.current[i] = el; }}
                type="button"
                key={`${cmd.kind}:${cmd.name}`}
                role="option"
                aria-selected={i === activeSlashIndex}
                className={`slash-menu-item${i === activeSlashIndex ? ' active' : ''}`}
                onMouseEnter={() => setSlashActiveIndex(i)}
                onClick={() => acceptSlashSuggestion(cmd)}
              >
                <span className="slash-menu-name">/{highlightMatch(cmd.name, slashTyped || '')}</span>
                {cmd.description && <span className="slash-menu-hint">{cmd.kind === 'command' && command.has(cmd.name) ? command(cmd.name) : cmd.description}</span>}
                {cmd.kind === 'skill' && (
                  <span className="slash-menu-badge">
                    {cmd.source === 'system'
                      ? ui('system')
                      : cmd.source === 'project'
                        ? ui('project')
                        : cmd.source === 'app'
                          ? ui('app')
                          : ui('personal')}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {showMentionMenu && (
          <div className="mention-menu" role="listbox" aria-label={t('projectFilesAndFolders')}>
            {showMentionCwdPrompt ? (
              <button
                type="button"
                role="option"
                aria-selected="true"
                className="mention-menu-empty mention-menu-action"
                onClick={() => { void chooseCwd(); }}
              >
                <FolderOpen className="mention-menu-icon" size={15} aria-hidden="true" />
                <span>{t('chooseAWorkingDirectory')}</span>
              </button>
            ) : mentionLoading ? (
              <div className="mention-menu-empty" role="option" aria-disabled="true">
                <LoaderCircle className="mention-menu-icon spinning" size={15} aria-hidden="true" />
                <span>{t('searchingProjectFiles')}</span>
              </div>
            ) : mentionError ? (
              mentionError.code === 'permission_denied' && window.claudeSessions?.openFilesAndFoldersSettings ? (
                <button type="button" className="mention-menu-empty mention-menu-action" onClick={openMentionPermissionSettings}>
                  <ShieldAlert className="mention-menu-icon" size={15} aria-hidden="true" />
                  <span>
                    {t('macosBlockedAccessTo')} <strong>{cwdBasename(mentionError.path || composerCwd)}</strong>
                    {ui('grantAccessInSettings')}
                  </span>
                </button>
              ) : (
                <div className="mention-menu-empty" role="option" aria-disabled="true">
                  <ShieldAlert className="mention-menu-icon" size={15} aria-hidden="true" />
                  <span>
                    {mentionError.code === 'permission_denied'
                      ? t('folderDenied', { folder: cwdBasename(mentionError.path || composerCwd) })
                      : mentionError.code === 'not_found'
                        ? t('folderMissing')
                        : mentionError.code === 'not_a_directory'
                          ? t('folderInvalid')
                          : mentionError.code === 'timeout'
                            ? t('folderTimeout')
                            : t('folderListFailed')}
                  </span>
                </div>
              )
            ) : mentionEntries.length === 0 ? (
              <div className="mention-menu-empty" role="option" aria-disabled="true">
                {t('noMatchingFiles')}
              </div>
            ) : (
              mentionEntries.map((entry, index) => {
                const separator = entry.path.lastIndexOf('/');
                const basename = separator >= 0 ? entry.path.slice(separator + 1) : entry.path;
                const dirname = separator >= 0 ? entry.path.slice(0, separator) : '';
                return (
                  <button
                    ref={(element) => { mentionItemRefs.current[index] = element; }}
                    type="button"
                    key={`${entry.kind}:${entry.path}`}
                    role="option"
                    aria-selected={index === activeMentionIndex}
                    className={`mention-menu-item${index === activeMentionIndex ? ' active' : ''}`}
                    title={entry.path}
                    onMouseEnter={() => setMentionActiveIndex(index)}
                    onClick={() => acceptMentionSuggestion(entry)}
                  >
                    {entry.kind === 'dir'
                      ? <Folder className="mention-menu-icon" size={15} aria-hidden="true" />
                      : <FileText className="mention-menu-icon" size={15} aria-hidden="true" />}
                    <span className="mention-menu-name">
                      {highlightMatch(basename, mentionQuery || '')}{entry.kind === 'dir' ? '/' : ''}
                    </span>
                    {dirname && <span className="mention-menu-dir">{dirname}</span>}
                  </button>
                );
              })
            )}
            {!mentionLoading && !mentionError && mentionWarning && mentionWarning.skipped > 0 && (
              <div className="mention-menu-footer">
                {mentionWarning.skipped} {mentionWarning.skipped === 1 ? 'folder' : 'folders'} {t('skippedNoPermission')}
              </div>
            )}
            {!mentionLoading && !mentionError && mentionTruncated && (
              <div className="mention-menu-footer">{t('showingFirst200Results')}</div>
            )}
          </div>
        )}
        <div className={`composer-morph ${voiceMorph}`} ref={composerMorphRef}>
          <div
            ref={textLayerRef}
            className={`composer-input-wrap${leadingCommand ? ' has-command' : ''}`}
            aria-hidden={voiceMorph === 'voice' || voiceMorph === 'to-voice' || undefined}
            // Without inert the hidden textarea still takes Tab focus and the
            // caret can land in an invisible box behind the orb.
            inert={voiceMorph === 'voice'}
            // Dictation swaps the box for its bar; the draft stays mounted so
            // the transcript can be spliced in where the caret was.
            hidden={dictating}
          >
            <div
              className="composer-resize-handle"
              onPointerDown={onHandlePointerDown}
              onDoubleClick={onHandleDoubleClick}
              role="separator"
              aria-orientation="horizontal"
              aria-label={ui('resizeMessageInput')}
            />
            {leadingCommand && (
              // Mirror of the textarea's text sitting behind it (textarea glyphs are
              // transparent while this is active), with the command token colored.
              // Same font/padding/wrapping keeps the two perfectly aligned; the
              // trailing zero-width space preserves a final empty line's height.
              <div className="composer-highlight" aria-hidden="true" ref={highlightRef}>
                <span className="slash-command">{leadingCommand}</span>
                {text.slice(leadingCommand.length)}
                {'​'}
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={text}
              placeholder={(textDisabled && disabledNotice) || visibleSuggestion || (submitMode === 'steer' ? ui('steerResponse') : ui('message'))}
              className={visibleSuggestion ? suggestionStyles.withHint : undefined}
              aria-describedby={visibleSuggestion ? suggestionHintId : undefined}
              disabled={textDisabled}
              rows={1}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
                setMentionUserActivated(true);
                autoResize();
              }}
              onSelect={(e) => {
                setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
              }}
              onClick={(e) => {
                setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                setMentionUserActivated(true);
              }}
              onKeyUp={(e) => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
                if ((showSlashMenu || showMentionMenu) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
                setCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
                setMentionUserActivated(true);
              }}
              onPaste={(e) => {
                if (busy || attachmentsDisabled || e.clipboardData.files.length === 0) return;
                addFiles(e.clipboardData.files);
              }}
              onScroll={(e) => { if (highlightRef.current) highlightRef.current.scrollTop = e.currentTarget.scrollTop; }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (showSlashMenu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                  e.preventDefault();
                  const delta = e.key === 'ArrowDown' ? 1 : -1;
                  setSlashActiveIndex((i) => (i + delta + slashSuggestions.length) % slashSuggestions.length);
                  return;
                }
                if (showSlashMenu && (e.key === 'Tab' || e.key === 'Enter')) {
                  e.preventDefault();
                  acceptSlashSuggestion(slashSuggestions[activeSlashIndex]);
                  return;
                }
                if (showSlashMenu && e.key === 'Escape') {
                  e.preventDefault();
                  setSlashMenuDismissed(true);
                  return;
                }
                if (showMentionMenu && mentionEntries.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                  e.preventDefault();
                  const delta = e.key === 'ArrowDown' ? 1 : -1;
                  setMentionActiveIndex((index) => (index + delta + mentionEntries.length) % mentionEntries.length);
                  return;
                }
                if (showMentionMenu && showMentionCwdPrompt && (e.key === 'Tab' || e.key === 'Enter')) {
                  e.preventDefault();
                  void chooseCwd();
                  return;
                }
                if (showMentionMenu && activeMentionIndex >= 0 && (e.key === 'Tab' || e.key === 'Enter')) {
                  e.preventDefault();
                  acceptMentionSuggestion(mentionEntries[activeMentionIndex]);
                  return;
                }
                if (showMentionMenu && e.key === 'Escape') {
                  e.preventDefault();
                  setMentionDismissed(true);
                  return;
                }
                if (visibleSuggestion && e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  acceptSuggestion();
                  return;
                }
                if (visibleSuggestion && e.key === 'Escape') {
                  e.preventDefault();
                  promptSuggestion.dismiss();
                  return;
                }
                if (visibleSuggestion && e.key === 'Enter' && !e.shiftKey) {
                  // Enter on an empty composer sends the suggestion as it is.
                  e.preventDefault();
                  promptSuggestion.dismiss();
                  void submitDraft(visibleSuggestion);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            {visibleSuggestion && (
              <ComposerSuggestionHint id={suggestionHintId} text={visibleSuggestion} onAccept={acceptSuggestion} />
            )}
          </div>
          {dictating && (
            <VoiceDictationBar
              state={voiceState}
              elapsedMs={dictation.elapsedMs}
              stream={dictation.stream}
              canSend={canSendDictation}
              onCancel={cancelDictation}
              onReview={() => finishDictation('review')}
              onSend={() => finishDictation('send')}
            />
          )}
          {voiceMorph !== 'text' && (
            <JarvisVoiceStage
              layerRef={voiceLayerRef}
              state={liveVoiceState}
              partial={liveVoicePartial}
              capability={liveVoiceCapability}
              filterState={liveVoiceFilterState}
              inputMuted={liveVoiceInputMuted}
              outputMuted={liveVoiceOutputMuted}
              onToggleInput={toggleLiveVoiceInputMuted}
              onToggleOutput={toggleLiveVoiceOutputMuted}
              onStop={stopJarvisVoice}
              onBackToText={closeJarvisVoice}
              hidden={voiceMorph === 'to-text'}
              computerOn={voiceComputerOn}
              turbo={voiceTurbo}
              dive={isDiveVoiceTurn(diveComputerRef.current)}
              aside={<>
                {computerNudge}
                <VoiceProviderBadge active={activeVoiceProvider}
                  codexSignedOut={liveVoiceCapability?.realtimeReason === 'codex_not_signed_in'} />
              </>}
            />
          )}
        </div>
        <ComposerToolbar
          onAddFiles={() => fileInputRef.current?.click()}
          attachmentsDisabled={busy || attachmentsDisabled}
          directAttachmentPicker={directAttachmentPicker}
          controls={{
            voice: liveVoiceEnabled && liveVoiceSupported ? (
                <ComposerVoiceButton state={liveVoiceState} brand={liveVoiceBrand} persona={effectiveVoicePersona}
                  disabled={liveVoiceInstalling || localVoiceRepairStarting || ((liveVoiceState === 'idle' || liveVoiceState === 'error') && (busy || voiceBusy))}
                  resumable={liveCallActive && !jarvisVoiceOpen}
                  onClick={toggleLiveVoice} />
            ) : undefined,
            model: composerActions,
            dictation: !liveVoiceSetupRequested ? <ComposerDictationButton disabled={busy || dictating} onStart={startDictation} /> : undefined,
            live: liveVoiceEnabled && liveVoiceSupported && (liveCallActive || liveVoiceSetupRequested) && !jarvisVoiceOpen ? (
              <ComposerVoiceSessionControls active={liveCallActive} inputMuted={liveVoiceInputMuted} outputMuted={liveVoiceOutputMuted}
                onToggleInput={toggleLiveVoiceInputMuted} onToggleOutput={toggleLiveVoiceOutputMuted} onStop={stopJarvisVoice} />
            ) : undefined,
            submit: <ComposerSubmitActions onSend={send} onStop={onStop} stopDisabled={stopDisabled} canSend={canSend} hideSend={dictating}
              busy={busy} submitMode={submitMode} steeringState={steeringState} />,
            extras: <>
              {permissionMode && onPermissionModeChange && <ComposerMenuGroup section="permissions">
                <PermissionModePicker mode={permissionMode} disabled={permissionModeDisabled} native={nativePermissionPicker}
                  onChange={next => { void changePermissionMode(next); }} onReset={() => { void changePermissionMode('default', true); }} />
              </ComposerMenuGroup>}
              <ComposerProjectControls
                archmap={surface !== 'chat-hud' && archmapCwd ? { path: archmapPath, checking: archmapChecking, onOpen: () => { void openDetectedArchmap(); } } : undefined} />
              <ComposerMenuGroup section="tools">
                {(onOpenMcp || onOpenPlugin) && <div className="composer-more-pair" role="group">
                  {onOpenMcp && <button type="button" className="composer-more-action" data-composer-menu-close onClick={onOpenMcp}><Plug size={16} aria-hidden="true" /><span>{tMore('mcp')}</span></button>}
                  {onOpenPlugin && <button type="button" className="composer-more-action" data-composer-menu-close onClick={onOpenPlugin}><Blocks size={16} aria-hidden="true" /><span>{tMore('plugins')}</span></button>}
                </div>}
              </ComposerMenuGroup>
            </>,
          }}
        />
        {(liveVoiceInstalling || localVoiceRepairStarting || localVoiceRepairError || statusLinePartial || liveVoiceFallbackNotice || liveVoiceError || (
          shouldShowLocalJarvisVoiceStatus
        )) && (
            <div className={`composer-live-voice-status ${(liveVoiceError && !liveVoiceInstalling && !localVoiceRepairStarting) || localVoiceRepairError ? 'error' : ''}`} role={(liveVoiceError && !liveVoiceInstalling && !localVoiceRepairStarting) || localVoiceRepairError ? 'alert' : 'status'}>
              {liveVoiceInstalling && liveVoiceInstallProgress ? (
                <div className="composer-live-voice-install-progress">
                  <div className="composer-live-voice-install-progress-head">
                    <span>{liveVoiceInstallLabel(liveVoiceInstallProgress)}</span>
                    <span>{liveVoiceInstallProgress.stage === 'runtime_download' && liveVoiceInstallProgress.totalBytes
                      ? t('voiceSetupRuntimePercent', { percent: Math.round((liveVoiceInstallProgress.receivedBytes || 0) / liveVoiceInstallProgress.totalBytes * 100) })
                      : t('voiceSetupStepShort', { step: liveVoiceInstallStep(liveVoiceInstallProgress.stage), total: 4 })}</span>
                  </div>
                  <div
                    className="composer-live-voice-install-progress-track"
                    role="progressbar"
                    aria-label={t('installingLocalSpeechModel')}
                    aria-valuenow={liveVoiceInstallPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuetext={liveVoiceInstallLabel(liveVoiceInstallProgress)}
                  >
                    <div
                      className="composer-live-voice-install-progress-fill"
                      style={{ width: `${liveVoiceInstallPercent}%` }}
                    />
                  </div>
                </div>
              ) : localVoiceRepairStarting && localVoiceRepairProgress ? (
                <div className="composer-live-voice-install-progress">
                  <div className="composer-live-voice-install-progress-head">
                    <span>{localVoiceRepairProgress.phase}</span>
                    <span>{Math.min(97, localVoiceRepairProgress.progress)}%</span>
                  </div>
                  <div
                    className="composer-live-voice-install-progress-track"
                    role="progressbar"
                    aria-label={t('installingLocalJarvisVoice')}
                    aria-valuenow={Math.min(97, localVoiceRepairProgress.progress)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="composer-live-voice-install-progress-fill"
                      style={{ width: `${Math.min(97, localVoiceRepairProgress.progress)}%` }}
                    />
                  </div>
                </div>
              ) : (
                <span>{localVoiceRepairError || liveVoiceError?.message || liveVoiceFallbackNotice || statusLinePartial || liveVoiceCapability?.reason}</span>
              )}
              {canRepairLocalJarvisVoice && !liveVoiceInstalling && !localVoiceRepairStarting && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => void installLocalJarvisVoice()}
                >
                  {t('installLocalJarvisVoice')}
                </button>
              )}
              {(liveVoiceError?.canAutoInstall || liveVoiceError?.installCommand) && (
                <>
                  {liveVoiceError.canAutoInstall && (
                    <button
                      type="button"
                      className="primary"
                      disabled={liveVoiceInstalling || localVoiceRepairStarting}
                      onClick={() => void installLiveVoice()}
                    >
                      {liveVoiceInstalling ? ui('installingSpeechModel') : ui('installSpeechModel')}
                    </button>
                  )}
                  {liveVoiceError.installCommand && (
                    <>
                      <code>{liveVoiceError.installCommand}</code>
                      <button type="button" onClick={() => void copyLiveVoiceInstallCommand()}>
                        {liveVoiceCommandCopied ? ui('copied') : liveVoiceError.canAutoInstall === false ? ui('copySetupLink') : ui('copyCommand')}
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
      </div>
      {(onCwdChange || composerProjectActions || composerFooter) && <div className={footerStyles.row}>
        {composerProjectActions}
        {onCwdChange && <ComposerWorkingDirectory key={conversationKey} path={cwdText} input={cwdDirInputRef} onPick={chooseCwd} onChange={changeCwd} />}
        {composerFooter}
      </div>}
      {voiceSetupOpen && (speechSetupNeeded || jarvisSetupNeeded) && (
        <VoiceSetupDialog
          stt={{
            needed: speechSetupNeeded,
            installing: liveVoiceInstalling,
            progress: liveVoiceInstallProgress,
            failure: liveVoiceError,
            onInstall: () => { void installLiveVoice(); },
            onCopySetup: () => { void copyLiveVoiceInstallCommand(); },
          }}
          tts={{
            needed: jarvisSetupNeeded,
            installing: localVoiceRepairStarting,
            progress: localVoiceRepairProgress,
            error: localVoiceRepairError,
            onInstall: () => { void installLocalJarvisVoice(); },
          }}
          onClose={() => setVoiceSetupOpen(false)}
        />
      )}
    </div>
  );
}


export const ChatComposer = ChatInput;
export default ChatComposer;
