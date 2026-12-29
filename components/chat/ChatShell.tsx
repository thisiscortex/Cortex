'use client';
import { VoiceHistoryNotice } from '../voice-history/VoiceHistoryNotice';
import { useSavedVoiceHistory } from '../voice-history/useSavedVoiceHistory';
import { placeSpeechAfterCall, projectSavedVoiceHistory } from '@/lib/voice/history-merge';

import { SelectionReplyLayer, selectionReplyScopeClass } from './selection-reply/SelectionReplyLayer';
import type { ReplyComposerApi } from './selection-reply/useReplyComposer';
import { quoteSelection } from '../session-side-chat/quoteSelection';
import { useAppStore } from '@/lib/stores/app-store';
import { MarkdownPathContext } from '../markdown/MarkdownPathContext';
import { VisualizeFollowUpContext, VisualizeSessionContext } from '../visualize/VisualizeFollowUpContext';
import SessionDebugController from '../session-debug/SessionDebugController';
import { PerspectiveController } from '../perspectives/PerspectiveController';
import { InstalledAppSourceContext } from '../installed-apps/InstalledAppSourceContext';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AssistantBrand,
  ChatViewProps,
  MessageArrival,
} from './types';
import {
  BADGE,
  isCliComposerSource,
  type CliProvider,
} from './types';
import type { VoiceTurnOptions } from '@/lib/voice/types';
import type { ChatMessage } from '@/lib/types';
import type { RealtimeExecutorThreadStarted } from '@/lib/voice/codex-realtime-client';
import {
  addVoiceMessageBaselineCounts,
  addNonVoiceTranscriptMarker,
  emptyRealtimeVoiceUiState,
  mergeRealtimeVoiceOverlay,
  realtimeVoiceUiReducer,
  removeNonVoiceTranscriptMarker,
  voiceMessageIdentityCounts,
  type NonVoiceTranscriptMarker,
  type RealtimeVoiceUiInput,
  type RealtimeVoiceUiState,
} from '@/lib/voice/realtime-ui';
import { isAutoInjectedUserText, stripRealtimeDelegationWrapper } from '@/lib/injected-messages';
import { ContextWindowProgress } from './primitives/ContextWindowProgress';
import { ThinkingBubble, GoalStatusBubble } from './primitives/ThinkingBubble';
import { ApprovalInline } from './composites/ApprovalBanner';
import { AskQuestionModal } from './composites/AskQuestionModal';
import { findPendingQuestion, hidesMessagesAfterQuestion, isPendingQuestionVisible } from './pendingQuestion';
import { useLiveTurnPendingQuestion } from './useLiveTurnPendingQuestion';
import { NativeAutomationButton } from './composites/ScheduleCard';
import { SessionHeader } from '../session-workspace/SessionHeader';
import ClaudeDesktopSessionPanel from '../external-session/ClaudeDesktopSessionPanel';
import { useClaudeDesktopRuntime } from '../external-session/useClaudeDesktopRuntime';
import { ChatBody } from './ChatBody';
import ChatGptTranscript from '../web-conversations/ChatGptTranscript';
import { ActiveTurnTail } from './ActiveTurnTail';
import { ChatInput } from './composer/ChatComposer';
import { liveTurnTailSnapshot } from '@/lib/live-turn-tail';
import { CalendarClock } from 'lucide-react';
import { useCliUpdateBusy } from '../updater/useCliUpdateBusy';
import { useContinuousHistory } from './history/useContinuousHistory';
import useMessageReveal from '../message-reveal/useMessageReveal';
import { MessageRevealCover } from '../message-reveal/MessageRevealCover';
import { HistoryLoadStatus } from './history/HistoryLoadStatus';
import { ScrollToEndButton } from './primitives/ScrollToEndButton';
import { SessionFindBar, sessionFindScopeClass } from './find/SessionFindBar';
import { SessionFindButton } from './find/SessionFindButton';
import { useSessionFind } from './find/useSessionFind';
import { useNotificationAttentionFocus } from '../task-notifications/useNotificationAttentionFocus';
import { useSubagentRegistry } from '../subagents/useSubagentRegistry';
import { isSubagentProvider } from '@/lib/subagent-support';
import { SubagentTree } from '../subagents/SubagentTree';
import { SubagentDrawer } from '../subagents/SubagentDrawer';
import { SubagentRunningStrip } from '../subagents/SubagentRunningStrip';
import { mergeSubagents, useLiveSubagents } from '../subagents/useLiveSubagents';
import type { SubagentRef } from '@/lib/types';
import { BackgroundTasksControl } from '../background-tasks/BackgroundTasksControl';
import { isBackgroundTaskProvider } from '@/lib/background-tasks/types';
import { gitReviewUrlForLocalSession } from '../git-review/turnChanges';
import { useTurnChanges } from '../git-review/useTurnChanges';
import { hydrateTurnChanges, PER_TURN_CHANGES_CONTRACT } from '../git-review/hydrateTurnChanges';
import {
  latestTurnAuthorityKey,
  latestTurnReloadKey,
  suppressChangeSummary,
  turnChangeAuthorityBlocked,
} from '../git-review/changeSummaryPresentation';
import { ChangeReviewActionsContext } from '../git-review/ChangeReviewActionsContext';

const SKIPPED_QUESTION_REPLY = 'I skipped this question. Continue without my answer.';

export function ChatShell({
  onOpenWebUrl,
  title,
  titlePending,
  onRenameTitle,
  meta,
  source,
  assistantBrand,
  messages,
  earlierMessageCount,
  hasEarlierMessages = false,
  readOnlyMessageCount = 0,
  mergedTurns,
  loadingEarlierMessages,
  historyLoadProgress,
  onLoadEarlierMessages,
  loading,
  error,
  errorContent,
  inlineErrorContent = false,
  turnNotice,
  errorContext,
  onSelfFixError,
  transcriptWarnings,
  statusBadge,
  overlayContent,
  floatingContent,
  onSendMessage,
  composerDisabled = false,
  composerTextCommand,
  onComposerTextCommandConsumed,
  attachmentsEnabled = true,
  directAttachmentPicker = false,
  onStopStreaming,
  responding,
  sendPreparing,
  observingExternalTurn,
  sessionWorking,
  sessionMetadataReady = true,
  steeringEnabled,
  steeringState,
  steeringError,
  onSteerMessage,
  hideThinkingBubble,
  chatDisabledReason,
  inputGate,
  emptyText,
  welcome,
  welcomeContent,
  pendingApproval,
  onApprovalDecision,
  permissionMode,
  onPermissionModeChange,
  permissionModeDisabled,
  ponytailMode,
  nativePermissionPicker = false,
  onCwdChange,
  headerLeadingActions,
  headerStatusActions,
  headerSubline,
  headerActions,
  headerMoreActions,
  nativeAutomationTarget,
  remoteControlTarget,
  feedbackTarget,
  onStartNativeAutomationSetup,
  composerActions,
  composerProjectActions,
  composerFooter,
  composerNotice,
  reviewPanel,
  gitReviewAvailable = false,
  onReviewChanges,
  onUndoChanges,
  browserContext,
  computerMacroContext,
  focusKey,
  composerInitialText,
  composerInitialFiles,
  conversationKey,
  conversationEpoch,
  composerAdoptionKey,
  contextUsage,
  goalLiveStatus,
  keepTurnsExpanded,
  provider,
  installedAppSource = null,
  perspectiveTarget,
  skills,
  onRefreshSkills,
  onOpenMcp,
  onOpenPlugin,
  voiceNarration,
  voiceMode,
  voiceName,
  voiceProvider,
  voiceSlug,
  voiceFilter,
  voicePersona,
  liveVoiceRequest,
  voiceDraftIdRef,
  voiceComputerSaving,
  voiceComputerControl,
  voiceComputerBackend,
  onEnableComputerControlForVoice,
  diveBlockedReason,
  diveAccessBusy,
  onRequestDiveAccess,
  voiceObsidian,
  voiceCapforge,
  voiceCortexBuilder,
  voiceSessionId,
  backgroundTaskSession,
  voiceCwd,
  voiceApproval,
  onVoiceApprovalDecision,
  onRealtimeVoiceTurnCompleted,
  onRealtimeVoiceCallStopped,
  onRealtimeVoiceApproval,
  onRealtimeVoiceThreadStarted,
  onRealtimeBrowserOpened,
  onExportTurn,
  onForkTurn,
  onForkChat,
  onRewindTurn,
  surface = 'workspace',
}: ChatViewProps) {
  const [realtimeVoiceUi, setRealtimeVoiceUi] = useState<RealtimeVoiceUiState>(() => emptyRealtimeVoiceUiState());
  const voiceMessagesRef = useRef(messages);
  voiceMessagesRef.current = messages;
  const voiceBaselineCountsRef = useRef<Map<string, number>>(new Map());
  const voiceBaselinePageStartRef = useRef<number | null>(null);
  const voiceNonVoiceTranscriptMarkersRef = useRef<NonVoiceTranscriptMarker[]>([]);
  const voiceNonVoiceMarkerSequenceRef = useRef(0);
  const earlierMessageCountRef = useRef(earlierMessageCount);
  earlierMessageCountRef.current = earlierMessageCount;
  const realtimeVoiceAdoptionKeyRef = useRef<string | null>(null);
  const currentConversationKeyRef = useRef(conversationKey);
  currentConversationKeyRef.current = conversationKey;
  const realtimeVoiceUiOwnerKeyRef = useRef<string | null>(null);
  // A live call also follows its own draft into the session its first task
  // creates (a Claude call starts no thread of its own to announce that).
  const liveDraftAdoption = realtimeVoiceUi.active && !!conversationKey && conversationKey === composerAdoptionKey;
  const liveDraftAdoptionRef = useRef(liveDraftAdoption);
  liveDraftAdoptionRef.current = liveDraftAdoption;
  const adoptedConversationRender = liveDraftAdoption || realtimeVoiceAdoptionKeyRef.current === conversationKey;
  if (adoptedConversationRender) realtimeVoiceUiOwnerKeyRef.current = conversationKey ?? null;
  const realtimeVoiceUiBelongsToConversation = !realtimeVoiceUiOwnerKeyRef.current
    || realtimeVoiceUiOwnerKeyRef.current === conversationKey;
  const visibleRealtimeVoiceUi = realtimeVoiceUiBelongsToConversation
    ? realtimeVoiceUi
    : emptyRealtimeVoiceUiState(realtimeVoiceUi.callId);
  const handleRealtimeVoiceUiInput = useCallback((input: RealtimeVoiceUiInput) => {
    if (input.kind === 'call_started') {
      realtimeVoiceUiOwnerKeyRef.current = currentConversationKeyRef.current ?? null;
      voiceBaselineCountsRef.current = voiceMessageIdentityCounts(voiceMessagesRef.current);
      voiceBaselinePageStartRef.current = earlierMessageCountRef.current ?? null;
      voiceNonVoiceTranscriptMarkersRef.current = [];
      voiceNonVoiceMarkerSequenceRef.current = 0;
    } else if (input.kind === 'reset') {
      realtimeVoiceUiOwnerKeyRef.current = null;
      voiceBaselineCountsRef.current = new Map();
      voiceBaselinePageStartRef.current = null;
      voiceNonVoiceTranscriptMarkersRef.current = [];
      voiceNonVoiceMarkerSequenceRef.current = 0;
    } else if (
      realtimeVoiceUiOwnerKeyRef.current
      && realtimeVoiceUiOwnerKeyRef.current !== currentConversationKeyRef.current
    ) {
      return;
    }
    setRealtimeVoiceUi((current) => realtimeVoiceUiReducer(current, input));
  }, []);
  const handleRealtimeVoiceThreadStarted = useCallback((thread: RealtimeExecutorThreadStarted) => {
    const continuationKey = thread.continuationOf
      ? `${thread.provider}:local:${thread.slug}:${thread.continuationOf}`
      : null;
    realtimeVoiceAdoptionKeyRef.current = (
      conversationKey?.startsWith(`draft:${thread.provider}:`)
      || conversationKey === continuationKey
    )
      ? `${thread.provider}:local:${thread.slug}:${thread.threadId}`
      : null;
    onRealtimeVoiceThreadStarted?.(thread);
  }, [conversationKey, onRealtimeVoiceThreadStarted]);
  const [replyComposer, setReplyComposer] = useState<ReplyComposerApi | null>(null);
  // The workspace publishes a side chat target only for a forkable local session.
  const sideChatAvailable = useAppStore((state) => state.sessionSideChatTarget !== null);
  const openSessionSideChat = useAppStore((state) => state.openSessionSideChat);
  const startSideChatFromSelection = useCallback(
    (text: string) => openSessionSideChat(quoteSelection(text)),
    [openSessionSideChat],
  );
  const [messageArrival, setMessageArrival] = useState<MessageArrival | null>(null);
  const historyKeyMapRef = useRef(new WeakMap<object, string>());
  const historyKeySequenceRef = useRef(0);
  const historyKeyFor = useCallback((message: ChatMessage) => {
    if (message.transcriptItemId) return `transcript-${conversationKey ?? 'unknown'}-${message.transcriptItemId}`;
    const existing = historyKeyMapRef.current.get(message);
    if (existing) return existing;
    const key = `history-${++historyKeySequenceRef.current}`;
    historyKeyMapRef.current.set(message, key);
    return key;
  }, [conversationKey]);
  const badge = source === 'local' && provider === 'meta'
    ? { label: 'Meta', className: 'source-badge meta' }
    : BADGE[source];
  const cliComposerSource = isCliComposerSource(source);
  const mcpComposerSource = source === 'local' || source === 'antigravity';
  // Replacing a provider CLI takes its binary away for a moment, so the server
  // refuses to start a turn on it. Reflect that in the composer instead of
  // letting someone write a message that is rejected on send.
  // `provider` carries the engine for a local conversation; the dedicated
  // antigravity/grok/kimi sources name their own CLI.
  const cliUpdating = useCliUpdateBusy(
    !cliComposerSource ? null : provider ?? (source === 'local' ? null : source as CliProvider),
  );
  const brand: AssistantBrand = source === 'chatgpt' ? 'openai' : assistantBrand ?? 'claude';
  const subagentProvider = isSubagentProvider(provider) ? provider : null;
  const subagentTurnActive = !!responding || !!observingExternalTurn || !!sessionWorking;
  const registrySubagents = useSubagentRegistry(subagentProvider, voiceSlug, voiceSessionId, subagentTurnActive);
  const liveSubagents = useLiveSubagents(conversationKey ?? null, subagentProvider, subagentTurnActive);
  const subagents = useMemo(() => mergeSubagents(registrySubagents, liveSubagents), [registrySubagents, liveSubagents]);
  const [selectedSubagent, setSelectedSubagent] = useState<SubagentRef | null>(null);
  const currentSubagent = selectedSubagent && (subagents.find((agent) => agent.id === selectedSubagent.id) || selectedSubagent);
  useEffect(() => { setSelectedSubagent(null); }, [voiceSessionId]);
  const backgroundTaskProvider = isBackgroundTaskProvider(provider) ? provider : null;
  const desktopControl = useClaudeDesktopRuntime(source === 'local' && provider === 'claude' && voiceSlug && voiceSessionId
    && !responding && !sessionWorking ? { slug: voiceSlug, sessionId: voiceSessionId } : null);
  const desktopRuntime = desktopControl.view?.runtime ?? null;
  const desktopActive = !!desktopRuntime && ['running', 'waiting_approval', 'stopping'].includes(desktopRuntime.phase);
  const transcriptResponding = !!responding || !!observingExternalTurn || !!sessionWorking || desktopActive;
  const realtimeProviderTurnActive = visibleRealtimeVoiceUi.active
    && visibleRealtimeVoiceUi.activeWorkGroupId !== null;

  const liveTurnQuestion = useLiveTurnPendingQuestion(conversationKey ?? null);
  const pending = useMemo(
    () => (onSendMessage ? liveTurnQuestion ?? findPendingQuestion(messages) : null),
    [liveTurnQuestion, messages, onSendMessage],
  );
  const [dismissedSig, setDismissedSig] = useState<string | null>(null);
  useNotificationAttentionFocus(() => setDismissedSig(null));
  // A dismissal covers one asked question, not the same wording asked later.
  useEffect(() => {
    if (!pending) setDismissedSig(null);
  }, [pending]);
  const steerQuestionReply = !!pending?.async && !!responding && !!steeringEnabled && !!onSteerMessage;
  const showQuestion = isPendingQuestionVisible({
    pending,
    dismissedSignature: dismissedSig,
    transcriptResponding,
    canSteer: steerQuestionReply,
  });
  const previousPageStart = voiceBaselinePageStartRef.current;
  if (
    previousPageStart !== null
    && earlierMessageCount !== undefined
    && earlierMessageCount < previousPageStart
  ) {
    const prependedCount = Math.min(previousPageStart - earlierMessageCount, messages?.length || 0);
    voiceBaselineCountsRef.current = addVoiceMessageBaselineCounts(
      voiceBaselineCountsRef.current,
      (messages || []).slice(0, prependedCount),
    );
    voiceBaselinePageStartRef.current = earlierMessageCount;
  }
  const savedVoiceHistory = useSavedVoiceHistory({
    provider: voiceProvider, slug: voiceSlug, sessionId: voiceSessionId, conversationKey,
    generation: visibleRealtimeVoiceUi.callId, epoch: conversationEpoch, enabled: !!messages && !loading && !error,
  });
  const savedVoiceProjection = useMemo(() => projectSavedVoiceHistory(messages,
    savedVoiceHistory.rows.filter(row => !visibleRealtimeVoiceUi.historyCallId || !row.id.startsWith(visibleRealtimeVoiceUi.historyCallId + ':'))),
    [messages, savedVoiceHistory.rows, visibleRealtimeVoiceUi.historyCallId]);
  const loadAllEarlierMessages = useCallback(async () => {
    const reads: Promise<boolean>[] = [];
    if (savedVoiceHistory.before !== null) reads.push(savedVoiceHistory.loadEarlier());
    if ((hasEarlierMessages || (earlierMessageCount ?? 0) > 0) && onLoadEarlierMessages) reads.push(onLoadEarlierMessages());
    return (await Promise.all(reads)).some(Boolean);
  }, [savedVoiceHistory.before, savedVoiceHistory.loadEarlier, hasEarlierMessages, earlierMessageCount, onLoadEarlierMessages]);

  const voiceMerge = useMemo(() => mergeRealtimeVoiceOverlay(
    savedVoiceProjection.messages,
    voiceBaselineCountsRef.current,
    visibleRealtimeVoiceUi.turns,
    visibleRealtimeVoiceUi.workGroups,
    voiceNonVoiceTranscriptMarkersRef.current,
  ), [savedVoiceProjection.messages, visibleRealtimeVoiceUi.turns, visibleRealtimeVoiceUi.workGroups]);

  const voiceCallEndedAt = useMemo(() => (visibleRealtimeVoiceUi.active ? Infinity : Date.now()),
    [visibleRealtimeVoiceUi.active, visibleRealtimeVoiceUi.callId]);
  const displayedVoiceTurns = useMemo(() => placeSpeechAfterCall(savedVoiceProjection.turns, voiceMerge.remainingTurns, voiceCallEndedAt),
    [savedVoiceProjection.turns, voiceMerge.remainingTurns, voiceCallEndedAt]);

  // Assigned once the transcript scroll hook below exists; sending must not
  // depend on hook order.
  const followTailRef = useRef<(() => () => void) | null>(null);
  const sendNonVoiceMessage = useCallback(async (
    sender: ((text: string, files?: File[], options?: VoiceTurnOptions) => Promise<void>) | undefined,
    text: string,
    files?: File[],
    options?: VoiceTurnOptions,
  ) => {
    // Sending is a return to the live conversation: bring the reader back to
    // the tail even if they had scrolled up into history.
    const cancelPendingFollow = sender ? followTailRef.current?.() : undefined;
    let markerId: string | null = null;
    if (
      sender
      // A voice call's own delegated request mirrors what was just said.
      && !options?.onReply
      && (
        visibleRealtimeVoiceUi.active
        || visibleRealtimeVoiceUi.turns.length > 0
        || visibleRealtimeVoiceUi.workGroups.length > 0
      )
    ) {
      const bubbleText = [
        text,
        ...(files || []).map((file) => `📎 ${file.name}`),
      ].filter(Boolean).join('\n');
      markerId = `typed:${visibleRealtimeVoiceUi.callId}:${voiceNonVoiceMarkerSequenceRef.current += 1}`;
      voiceNonVoiceTranscriptMarkersRef.current = addNonVoiceTranscriptMarker(
        voiceNonVoiceTranscriptMarkersRef.current,
        'user',
        bubbleText,
        visibleRealtimeVoiceUi.eventOrder + 0.5,
        markerId,
      );
    }
    try {
      await sender?.(text, files, options);
    } catch (error) {
      cancelPendingFollow?.();
      if (markerId) {
        voiceNonVoiceTranscriptMarkersRef.current = removeNonVoiceTranscriptMarker(
          voiceNonVoiceTranscriptMarkersRef.current,
          markerId,
        );
      }
      throw error;
    } finally {
      // A command intercepted without appending a row must not leave a future
      // transcript update armed. A real optimistic append commits before the
      // next frame and consumes this token in the history layout effect.
      if (cancelPendingFollow) requestAnimationFrame(cancelPendingFollow);
    }
  }, [
    visibleRealtimeVoiceUi.active,
    visibleRealtimeVoiceUi.callId,
    visibleRealtimeVoiceUi.eventOrder,
    visibleRealtimeVoiceUi.turns.length,
    visibleRealtimeVoiceUi.workGroups.length,
  ]);
  const sendOrdinaryMessage = useCallback(
    (text: string, files?: File[], options?: VoiceTurnOptions) => (
      sendNonVoiceMessage(onSendMessage, text, files, options)
    ),
    [onSendMessage, sendNonVoiceMessage],
  );
  const sendSteeringMessage = useCallback(
    (text: string) => sendNonVoiceMessage(
      onSteerMessage ? (value) => onSteerMessage(value) : undefined,
      text,
    ),
    [onSteerMessage, sendNonVoiceMessage],
  );
  const messagesWithVoiceMetadata = voiceMerge.messages;
  // Stable suggestion callback: the inline `(text) => sendOrdinaryMessage(text)`
  // form below would give ChatBody a new prop identity on every render and
  // defeat its memo. The capability ternary stays inline at the call site.
  const pickSuggestion = useCallback(
    (text: string) => sendOrdinaryMessage(text),
    [sendOrdinaryMessage],
  );

  const visibleMessages = useMemo(() => {
    if (!messagesWithVoiceMetadata) return messagesWithVoiceMetadata;
    const hidden = new Set<number>();
    for (let i = 0; i < messagesWithVoiceMetadata.length; i++) {
      const m = messagesWithVoiceMetadata[i];
      if (m.role === 'user' && isAutoInjectedUserText(m.text)) {
        hidden.add(i);
        continue;
      }
      if (m.role === 'user' && stripRealtimeDelegationWrapper(m.text) === '' && !m.images?.length && !m.files?.length) {
        hidden.add(i);
        continue;
      }
      if (!hidesMessagesAfterQuestion(m)) continue;
      for (let j = i + 1; j < messagesWithVoiceMetadata.length && messagesWithVoiceMetadata[j].role !== 'user'; j++) {
        hidden.add(j);
      }
    }
    return hidden.size ? messagesWithVoiceMetadata.filter((_, i) => !hidden.has(i)) : messagesWithVoiceMetadata;
  }, [messagesWithVoiceMetadata]);
  const renderedMessages = visibleMessages;
  const latestTurnReviewUrl = useMemo(() => (
    surface === 'workspace' && source === 'local' && renderedMessages !== null
      && sessionMetadataReady && gitReviewAvailable && provider && voiceSlug && voiceSessionId
      ? gitReviewUrlForLocalSession(provider, voiceSlug, voiceSessionId)
      : null
  ), [gitReviewAvailable, provider, renderedMessages, sessionMetadataReady, source, surface, voiceSessionId, voiceSlug]);
  const changeTurnActive = turnChangeAuthorityBlocked({
    loading,
    transcriptReady: renderedMessages != null,
    responding: !!responding,
    sendPreparing: !!sendPreparing,
    observingExternalTurn: !!observingExternalTurn,
    sessionWorking: !!sessionWorking,
    desktopActive,
    voiceActive: visibleRealtimeVoiceUi.active,
    steeringActive: !!steeringState && steeringState !== 'idle',
  });
  const turnChangesHistorySince = useMemo(() => renderedMessages?.reduce<number | null>((earliest, message) => {
    const parsed = typeof message.timestamp === 'number' ? message.timestamp : Date.parse(message.timestamp || '');
    return Number.isFinite(parsed) && (earliest === null || parsed < earliest) ? parsed : earliest;
  }, null) ?? null, [renderedMessages]);
  const turnChanges = useTurnChanges({
    reviewUrl: latestTurnReviewUrl,
    authorityKey: latestTurnAuthorityKey(
      renderedMessages,
      conversationKey,
      conversationEpoch,
      historyKeyFor,
    ),
    reloadKey: `${latestTurnReloadKey(renderedMessages)}:${changeTurnActive ? 'active' : 'idle'}`,
    historySince: turnChangesHistorySince,
  });
  const presentedMessages = useMemo(() => (
    renderedMessages
      ? suppressChangeSummary(hydrateTurnChanges(renderedMessages, turnChanges.baselines), null)
      : renderedMessages
  ), [renderedMessages, turnChanges.baselines]);
  const undoTurnChanges = useMemo(() => onUndoChanges
    ? async (baselineId: string) => {
      await onUndoChanges(baselineId);
      turnChanges.markUndone(baselineId);
      turnChanges.refresh();
    }
    : undefined, [onUndoChanges, turnChanges.markUndone, turnChanges.refresh]);
  const changeReviewActions = useMemo(() => ({
    undoDisabled: changeTurnActive || !latestTurnReviewUrl,
  }), [changeTurnActive, latestTurnReviewUrl]);

  const transcriptOwnerKey = conversationEpoch === undefined
    ? conversationKey
    : `view:${conversationEpoch}`;
  const { bodyRef, handleScroll, scrollActiveTail, atEnd, scrollToEnd, followTail, releaseTail } = useContinuousHistory({
    messages: visibleMessages,
    conversationKey: transcriptOwnerKey,
    loading,
    // A bounded semantic load deliberately yields on a pathological turn.
    // Anchor compensation can emit another upward scroll; keep that from
    // silently starting the next batch before the reader chooses Continue.
    hasEarlier: (hasEarlierMessages || (earlierMessageCount ?? 0) > 0 || savedVoiceHistory.before !== null)
      && historyLoadProgress?.status !== 'limited',
    loadingEarlier: loadingEarlierMessages,
    loadEarlier: savedVoiceHistory.before !== null ? loadAllEarlierMessages : onLoadEarlierMessages,
  });
  followTailRef.current = followTail;
  // Find only exists while a conversation with content is open: not on the
  // "pick a session" screen (messages === null) or an empty draft.
  const findEnabled = surface !== 'chat-hud' && !!visibleMessages && (visibleMessages.length > 0 || transcriptResponding);
  const find = useSessionFind({ bodyRef, enabled: findEnabled, conversationKey: transcriptOwnerKey, onReveal: releaseTail });
  // A Global Search match for this conversation: read older pages until the
  // message is loaded, then scroll to it.
  const revealCovering = useMessageReveal({
    scope: conversationKey ? { kind: 'local', conversationKey } : null,
    rootRef: bodyRef,
    messages: presentedMessages,
    hasEarlier: (hasEarlierMessages || (earlierMessageCount ?? 0) > 0) && historyLoadProgress?.status !== 'limited',
    loadingEarlier: loadingEarlierMessages,
    loadEarlier: onLoadEarlierMessages,
    onBeforeReveal: releaseTail,
  });
  const totalVisibleUserCount = useMemo(
    () => (visibleMessages ?? []).filter((message) => message.role === 'user').length,
    [visibleMessages],
  );
  const streamingTextVisible = useMemo(() => {
    if (!responding || !hideThinkingBubble) return false;
    const last = renderedMessages?.[renderedMessages.length - 1];
    if (last?.role === 'assistant' && !last.toolUses?.length) return true;
    // Do not subscribe the shell to token deltas: it would reintroduce the
    // root render fan-out the tail boundary removes. On the coarse render that
    // first exposes `streamingReply`, read the tail once so its text replaces,
    // rather than sits beside, the old thinking bubble.
    return liveTurnTailSnapshot(conversationKey ?? null).messages.some(
      (message) => message.role === 'assistant' && !!message.text && !message.toolUses?.length,
    );
  }, [conversationKey, hideThinkingBubble, renderedMessages, responding]);
  // The active-turn tail owns the streaming/waiting indicator. This coarse
  // flag flips when the turn first emits activity, so the shell never retains
  // a second ThinkingBubble while the tail's first reveal is still empty.
  const suppressThinkingBubble = !!responding && !!hideThinkingBubble;

  useLayoutEffect(() => {
    const adoptedInPlace = liveDraftAdoptionRef.current || realtimeVoiceAdoptionKeyRef.current === conversationKey;
    realtimeVoiceAdoptionKeyRef.current = null;
    if (!adoptedInPlace) handleRealtimeVoiceUiInput({ kind: 'reset' });
  }, [conversationKey, handleRealtimeVoiceUiInput]);

  const answerQuestion = (text: string) => {
    if (!onSendMessage || !pending) return;
    const { signature } = pending;
    setDismissedSig(signature);
    if (!steerQuestionReply) {
      sendOrdinaryMessage(text);
      return;
    }
    // The turn can finish first. Reopen the card so the answer is sent as the next message.
    void sendSteeringMessage(text).catch(() => {
      setDismissedSig((current) => (current === signature ? null : current));
    });
  };

  const dismissQuestion = () => {
    if (!pending) return;
    setDismissedSig(pending.signature);
    // A Codex turn waiting on an async answer keeps sleeping until it hears back.
    if (steerQuestionReply) void sendSteeringMessage(SKIPPED_QUESTION_REPLY).catch(() => {});
  };

  useEffect(() => {
    scrollActiveTail();
  }, [messages, pendingApproval, visibleRealtimeVoiceUi.turns, visibleRealtimeVoiceUi.workGroups, savedVoiceProjection.turns, transcriptResponding, scrollActiveTail]);

  // The tail scroll above is a no-op once the user has scrolled up, which left
  // new permission cards rendered below the fold. A card blocks the turn until
  // it is answered, so bring each new one into view regardless.
  // The prompt carries no id here; a new card is a new state object.
  const shownApprovalRef = useRef<typeof pendingApproval>(null);
  useEffect(() => {
    if (!pendingApproval || shownApprovalRef.current === pendingApproval) {
      shownApprovalRef.current = pendingApproval ?? null;
      return;
    }
    shownApprovalRef.current = pendingApproval;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // The live card renders after the transcript, so it is the last one.
    const cards = bodyRef.current?.querySelectorAll('.approval-card');
    cards?.[cards.length - 1]?.scrollIntoView({
      block: 'nearest',
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [pendingApproval, bodyRef]);

  const startMessageArrival = () => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setMessageArrival({
      id: Date.now(),
      userCountBeforeSend: (messages ?? []).filter((message) => message.role === 'user').length,
    });
  };

  useEffect(() => {
    if (!messageArrival) return;
    const userCount = (messages ?? []).filter((message) => message.role === 'user').length;
    if (userCount <= messageArrival.userCountBeforeSend) return;
    const timeout = window.setTimeout(() => {
      setMessageArrival((current) => current?.id === messageArrival.id ? null : current);
    }, 360);
    return () => window.clearTimeout(timeout);
  }, [messageArrival, messages]);

  return (
    <InstalledAppSourceContext.Provider value={installedAppSource}>
    <VisualizeSessionContext.Provider value={conversationKey || ''}>
    <VisualizeFollowUpContext.Provider value={onSendMessage && !inputGate && !loading ? async (prompt) => {
      if (transcriptResponding) {
        if (!replyComposer?.prefill) throw new Error('Composer unavailable');
        replyComposer.prefill(prompt);
      } else {
        await sendOrdinaryMessage(prompt);
      }
    } : null}>
    <SessionDebugController sessionId={voiceSessionId || undefined}>
    <PerspectiveController target={perspectiveTarget ?? null} busy={!!responding} messages={presentedMessages} conversationKey={conversationKey} hasEarlier={hasEarlierMessages} historyEnabled={surface === 'workspace' && source === 'local' && !visibleRealtimeVoiceUi.active}>
    <MarkdownPathContext.Provider value={cliComposerSource ? voiceCwd : undefined}>
    <div id="main" data-chat-surface={surface}>
      <SessionHeader
        headerLeadingActions={headerLeadingActions}
        badgeClassName={badge.className}
        badgeLabel={badge.label}
        title={title}
        titlePending={titlePending}
        onRenameTitle={onRenameTitle}
        observingExternalTurn={observingExternalTurn || (!responding && desktopActive)}
        headerStatusActions={headerStatusActions}
        headerSubline={headerSubline}
        headerActions={subagents.length || headerActions || backgroundTaskProvider ? <>
          <BackgroundTasksControl
            provider={backgroundTaskProvider}
            slug={backgroundTaskSession?.slug ?? voiceSlug}
            sessionId={backgroundTaskSession?.sessionId ?? voiceSessionId}
            active={subagentTurnActive}
          />
          <SubagentTree agents={subagents} onView={setSelectedSubagent} />
          {headerActions}
        </> : undefined}
        headerMoreActions={findEnabled ? (
          <>
            <SessionFindButton open={find.open} onClick={find.open ? find.close : find.show} />
            {headerMoreActions}
          </>
        ) : headerMoreActions}
        nativeAutomationTarget={nativeAutomationTarget}
        remoteControlTarget={remoteControlTarget}
        feedbackTarget={feedbackTarget}
        onStartNativeAutomationSetup={onStartNativeAutomationSetup}
      />
      <div className={`chat-stage${floatingContent ? ' has-floating-content' : ''}`}>
        {revealCovering && <MessageRevealCover />}
        <div
          id="chat-body"
          className={`${sessionFindScopeClass} ${selectionReplyScopeClass}`}
          data-turn-changes-contract={PER_TURN_CHANGES_CONTRACT}
          ref={bodyRef}
          onScroll={handleScroll}
        >
          <HistoryLoadStatus
            loading={!!loadingEarlierMessages}
            progress={historyLoadProgress}
            onContinue={onLoadEarlierMessages}
          />
          {!!transcriptWarnings?.length && (
            <div className="transcript-warning" role="status">
              {transcriptWarnings.map((warning) => <span key={warning}>{warning}</span>)}
            </div>
          )}
          <VoiceHistoryNotice message={savedVoiceHistory.error || visibleRealtimeVoiceUi.historyWarning}
            retry={savedVoiceHistory.error ? savedVoiceHistory.retry : undefined} />
          {statusBadge && <div className="chat-status-badge-slot">{statusBadge}</div>}
          {inlineErrorContent && errorContent}
          <ChangeReviewActionsContext.Provider value={changeReviewActions}>
          <ChatGptTranscript source={source} conversationKey={conversationKey ?? ''} messages={presentedMessages} onOpenUrl={onOpenWebUrl}>
          {(shownMessages) => (
          <ChatBody
            key={`history-${transcriptOwnerKey ?? 'none'}`}
            messages={shownMessages}
            loading={loading}
            error={inlineErrorContent ? null : error}
            errorContent={inlineErrorContent ? undefined : errorContent}
            errorContext={errorContext}
            onSelfFixError={onSelfFixError}
            emptyText={emptyText}
            hideEmptyState={surface === 'chat-hud'}
            welcome={welcome}
            welcomeContent={welcomeContent}
            source={source}
            brand={brand}
            onPickSuggestion={onSendMessage && !observingExternalTurn && !sessionWorking ? pickSuggestion : undefined}
            streaming={streamingTextVisible}
            responding={transcriptResponding}
            onReviewChanges={onReviewChanges}
            onUndoChanges={undoTurnChanges}
            onExportTurn={onExportTurn}
            onForkTurn={onForkTurn}
            onRewindTurn={onRewindTurn}
            keepTurnsExpanded={keepTurnsExpanded}
            animateUserOrdinal={messageArrival?.userCountBeforeSend}
            realtimeVoiceTurns={displayedVoiceTurns}
            realtimeVoiceWorkGroups={voiceMerge.remainingWorkGroups}
            readOnlyBeforeMessageIndex={readOnlyMessageCount}
            brainHistorySection="history"
            mergedTurns={mergedTurns}
            messageKey={historyKeyFor}
            subagents={subagents}
            onViewSubagent={setSelectedSubagent}
          />
          )}
          </ChatGptTranscript>
          <ActiveTurnTail
            key={`tail-${transcriptOwnerKey ?? 'none'}`}
            conversationKey={conversationKey ?? null}
            subagents={subagents}
            onViewSubagent={setSelectedSubagent}
            source={source}
            brand={brand}
            baseUserCount={totalVisibleUserCount}
            keepTurnsExpanded={keepTurnsExpanded}
            onReviewChanges={onReviewChanges}
            onUndoChanges={undoTurnChanges}
            onExportTurn={onExportTurn}
            onTailUpdate={scrollActiveTail}
            waiting={!goalLiveStatus
              && !(pendingApproval && onApprovalDecision)
              && desktopRuntime?.phase !== 'waiting_approval'}
          />
          </ChangeReviewActionsContext.Provider>
          {turnNotice}
          <SubagentRunningStrip agents={subagentTurnActive ? subagents : []} onView={setSelectedSubagent} />
          {overlayContent && <div className="chat-body-overlay">{overlayContent}</div>}
          {pendingApproval && onApprovalDecision && (
            <ApprovalInline
              approval={pendingApproval}
              onDecision={onApprovalDecision}
              availableDecisions={pendingApproval.availableDecisions}
            />
          )}
          <ClaudeDesktopSessionPanel runtime={desktopRuntime} busy={desktopControl.busy} error={desktopControl.error} onAction={desktopControl.act} />
          {goalLiveStatus
            ? (
              <GoalStatusBubble
                info={goalLiveStatus}
                brand={brand}
                onDisableAutoContinue={goalLiveStatus.status === 'usage_limited' && !goalLiveStatus.stopped ? onStopStreaming : undefined}
              />
            )
            : transcriptResponding
            && !suppressThinkingBubble
            && !pendingApproval
            && desktopRuntime?.phase !== 'waiting_approval'
            && <ThinkingBubble brand={brand} />}
        </div>
        <ScrollToEndButton visible={!atEnd && !loading} onClick={scrollToEnd} />
        <SessionFindBar find={find} />
        <SelectionReplyLayer bodyRef={bodyRef} sessionKey={conversationKey ?? ''} composer={replyComposer}
          enabled={cliComposerSource && !!conversationKey && !!onSendMessage && !inputGate && !loading}
          assistant={provider ? ({claude: 'Claude', codex: 'Codex', meta: 'Meta', local: 'Local LLM', antigravity: 'Antigravity', grok: 'Grok', kimi: 'Kimi'} as const)[provider] : badge.label}
          readOnlyBefore={readOnlyMessageCount} onReplyStart={releaseTail}
          onStartSideChat={sideChatAvailable && cliComposerSource && conversationKey ? startSideChatFromSelection : undefined} />
        {floatingContent}
      </div>
      {reviewPanel}
      {inputGate
        ? inputGate
        : onSendMessage
          ? (
            <ChatInput
              onReplyComposerChange={setReplyComposer}
              onSend={responding && steeringEnabled && onSteerMessage ? sendSteeringMessage : sendOrdinaryMessage}
              onSendStart={responding && steeringEnabled ? undefined : startMessageArrival}
              submitMode={responding && steeringEnabled ? 'steer' : 'send'}
              steeringState={steeringState}
              steeringError={steeringError}
              onStop={responding || sendPreparing ? onStopStreaming : desktopRuntime?.canStop || desktopRuntime?.phase === 'stopping'
                ? () => { void desktopControl.act('stop', desktopRuntime?.controlId ?? undefined); } : undefined}
              stopDisabled={!responding && !sendPreparing && (desktopControl.busy || desktopRuntime?.phase === 'stopping')}
              disabled={composerDisabled || cliUpdating || !!observingExternalTurn || !!sessionWorking || desktopActive || realtimeProviderTurnActive || (responding && !steeringEnabled)}
              disabledNotice={cliUpdating ? 'Updating this provider\u2019s CLI\u2026 chat resumes when it finishes.' : undefined}
              attachmentsDisabled={transcriptResponding || realtimeProviderTurnActive || !attachmentsEnabled}
              directAttachmentPicker={directAttachmentPicker}
              permissionMode={cliComposerSource ? permissionMode : undefined}
              onPermissionModeChange={cliComposerSource ? onPermissionModeChange : undefined}
              permissionModeDisabled={permissionModeDisabled}
              ponytailMode={ponytailMode}
              nativePermissionPicker={nativePermissionPicker}
              cwd={welcome ? meta : undefined}
              onCwdChange={welcome ? onCwdChange : undefined}
              composerActions={cliComposerSource ? composerActions : undefined}
              composerProjectActions={cliComposerSource ? composerProjectActions : undefined}
              composerFooter={cliComposerSource ? (contextUsage ? (
                <div className="composer-session-metrics">
                  <ContextWindowProgress usage={contextUsage} />
                  {composerFooter}
                </div>
              ) : composerFooter) : undefined}
              composerNotice={cliComposerSource ? composerNotice : undefined}
              slashCommandsEnabled={cliComposerSource}
              browserContext={browserContext}
              computerMacroContext={computerMacroContext}
              conversationKey={conversationKey}
              conversationAdoptionKey={composerAdoptionKey}
              textCommand={composerTextCommand}
              onTextCommandConsumed={onComposerTextCommandConsumed}
              onForkChat={onForkChat}
              focusKey={focusKey}
              initialText={composerInitialText}
              initialFiles={composerInitialFiles}
              provider={mcpComposerSource ? provider : undefined}
              skills={mcpComposerSource ? skills : undefined}
              onRefreshSkills={mcpComposerSource ? onRefreshSkills : undefined}
              onOpenMcp={mcpComposerSource ? onOpenMcp : undefined}
              onOpenPlugin={source === 'local' ? onOpenPlugin : undefined}
              liveVoiceEnabled={surface !== 'chat-popup' && cliComposerSource && !observingExternalTurn && !sessionWorking && !desktopActive && !loading && sessionMetadataReady}
              liveVoiceNarration={voiceNarration}
              voiceMode={voiceMode}
              voiceCwd={cliComposerSource ? voiceCwd : undefined}
              voiceName={voiceName}
              voiceProvider={voiceProvider}
              voiceSlug={voiceSlug}
              voiceFilter={voiceFilter}
              voicePersona={voicePersona}
              liveVoiceRequest={liveVoiceRequest}
              voiceDraftIdRef={voiceDraftIdRef}
              voiceComputerSaving={voiceComputerSaving}
              voiceComputerControl={voiceComputerControl}
              voiceComputerBackend={voiceComputerBackend}
              onEnableComputerControlForVoice={onEnableComputerControlForVoice}
              diveBlockedReason={diveBlockedReason}
              diveAccessBusy={diveAccessBusy}
              onRequestDiveAccess={onRequestDiveAccess}
              voiceObsidian={voiceObsidian}
              voiceCapforge={voiceCapforge}
              voiceCortexBuilder={voiceCortexBuilder}
              surface={surface === 'chat-popup' ? 'workspace' : surface}
              voiceSessionId={voiceSessionId}
              voiceApproval={voiceApproval}
              onVoiceApprovalDecision={onVoiceApprovalDecision}
              onRealtimeVoiceTurnCompleted={onRealtimeVoiceTurnCompleted}
              onRealtimeVoiceCallStopped={onRealtimeVoiceCallStopped}
              onRealtimeVoiceApproval={onRealtimeVoiceApproval}
              onRealtimeVoiceThreadStarted={handleRealtimeVoiceThreadStarted}
              onRealtimeBrowserOpened={onRealtimeBrowserOpened}
              onRealtimeVoiceUiInput={handleRealtimeVoiceUiInput}
            />
          )
          : chatDisabledReason
            ? <div id="chat-disabled-notice">{chatDisabledReason}</div>
            : null}
      {showQuestion && pending && (
        <AskQuestionModal
          questions={pending.questions}
          onSubmit={answerQuestion}
          onDismiss={dismissQuestion}
          onClose={() => setDismissedSig(pending.signature)}
        />
      )}
      {currentSubagent && voiceSlug && voiceSessionId && (
        <SubagentDrawer agent={currentSubagent} slug={voiceSlug} sessionId={voiceSessionId} onClose={() => setSelectedSubagent(null)} />
      )}
    </div>
    </MarkdownPathContext.Provider>
    </PerspectiveController>
    </SessionDebugController>
    </VisualizeFollowUpContext.Provider>
    </VisualizeSessionContext.Provider>
    </InstalledAppSourceContext.Provider>
  );
}

export default ChatShell;
