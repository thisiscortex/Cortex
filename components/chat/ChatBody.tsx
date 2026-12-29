import { liveVoiceInsertionIndex, savedVoiceInsertionIndex } from '@/lib/voice/history-merge';
import { ChatGptMarkupContext } from '../markdown/ChatGptMarkupContext';
import { memo, useMemo, type ReactNode } from 'react';
import { usePerspectiveAvatar } from '../perspectives/PerspectiveAvatarContext';
import { BrainChangeDivider } from '../perspectives/BrainChangeDivider';
import type { ChatMessage, SubagentRef, ToolUse } from '@/lib/types';
import type { AssistantBrand, Source } from './types';
import { isCliComposerSource } from './types';
import { assistantTurnModels } from '@/lib/turn-model';
import { useFilePreviewChips } from '../file-preview/useFilePreviewChips';
import { formatText } from '../format';
import FixableErrorBlock, { type FixableErrorContext } from '../FixableErrorBlock';
import FolderAccessErrorCard from '../folder-access/FolderAccessErrorCard';
import NetworkErrorCard from '../network-status/NetworkErrorCard';
import { isNetworkUnavailableCode, isNetworkUnavailableMessage } from '@/lib/network/network-unavailable';
import { FOLDER_ACCESS_DENIED_CODE } from '@/lib/folder-access/area';
import VoiceTurnBubbles from '../VoiceTurnBubbles';
import VoiceWorkChip from '../VoiceWorkChip';
import { AssistantAvatar } from './primitives/AssistantAvatar';
import { ToolUseView } from './composites/ToolInvocationBlock';
import { ThinkingDisclosure, shouldCollapseAssistantTurn, visibleMessageText } from './composites/TurnActivityDisclosure';
import { parseAskQuestions } from './composites/AskQuestionModal';
import { MessageRow, AssistantTurnRow, VoiceAssistantTurnRow } from './composites/MessageRow';
import { ActiveTurnRow } from './composites/ActiveTurnRow';
import { InterruptedTurnNotice } from './primitives/InterruptedTurnNotice';
import { MergedTurnsBlock, mergedTurnsPlacement, type MergedTurnsBlockData } from './composites/MergedTurnsBlock';
import { ForkFromHereButton } from '../session-fork/ForkFromHereButton';
import { RewindToHereButton } from '../session-rewind/RewindToHereButton';
import { parentSubagentAnswerFallbacks } from '../subagents/parentSubagentPresentation';
import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import type { SessionRewindTarget } from '@/lib/session-rewind/types';
import {
  realtimeVoiceOverlayInsertionIndex,
  type VoiceTurn,
  type VoiceWorkEntry,
  type VoiceWorkGroup,
} from '@/lib/voice/realtime-ui';
import {
  History,
  Lightbulb,
  PenLine,
  RotateCcw,
  Search,
  TestTubeDiagonal,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

export const WELCOME_SUGGESTIONS: Record<Source, { icon: LucideIcon; textKey: string }[]> = {
  local: [
    { icon: Search, textKey: 'explainArchitecture' },
    { icon: Lightbulb, textKey: 'findAndFixBug' },
    { icon: RotateCcw, textKey: 'reviewRecentChanges' },
    { icon: TestTubeDiagonal, textKey: 'writeTests' },
  ],
  cowork: [
    { icon: Search, textKey: 'summarizeLastWork' },
    { icon: History, textKey: 'pickupWhereLeftOff' },
  ],
  claude: [
    { icon: Lightbulb, textKey: 'helpThinkThroughProblem' },
    { icon: PenLine, textKey: 'draftSomething' },
    { icon: History, textKey: 'continueConversation' },
  ],
  chatgpt: [
    { icon: Lightbulb, textKey: 'helpThinkThroughProblem' },
    { icon: PenLine, textKey: 'draftSomething' },
    { icon: History, textKey: 'continueConversation' },
  ],
  antigravity: [],
  gemini: [],
  grok: [
    { icon: Search, textKey: 'explainArchitecture' },
    { icon: Lightbulb, textKey: 'findAndFixBug' },
    { icon: RotateCcw, textKey: 'reviewRecentChanges' },
    { icon: TestTubeDiagonal, textKey: 'writeTests' },
  ],
  kimi: [
    { icon: Search, textKey: 'explainArchitecture' },
    { icon: Lightbulb, textKey: 'findAndFixBug' },
    { icon: RotateCcw, textKey: 'reviewRecentChanges' },
    { icon: TestTubeDiagonal, textKey: 'writeTests' },
  ],
  'grok-web': [],
  callbot: [],
};

export function greetingForHour(hour: number): string {
  if (hour < 5) return 'workingLate';
  if (hour < 12) return 'goodMorning';
  if (hour < 18) return 'goodAfternoon';
  return 'goodEvening';
}

export function WelcomeHero({ source, onPick }: { source: Source; onPick?: (text: string) => void }) {
  const t = useTranslations('chat');
  const greeting = useMemo(() => t(greetingForHour(new Date().getHours())), [t]);
  const suggestions = WELCOME_SUGGESTIONS[source] ?? WELCOME_SUGGESTIONS.local;
  return (
    <div className="welcome-hero">
      <div className="welcome-greeting-row">
        <img className="welcome-mark-icon" src="/cortex-mark.png" alt="" aria-hidden="true" />
        <h1 className="welcome-greeting">{greeting}</h1>
      </div>
      <p className="welcome-subtitle">{t('howCanIHelpYouToday')}</p>
      {onPick && (
        <div className="welcome-suggestions">
          {suggestions.map((s) => {
            const Icon = s.icon;
            const translatedText = t(s.textKey as any);
            return (
              <button
                key={s.textKey}
                type="button"
                className="welcome-chip"
                onClick={() => onPick(translatedText)}
              >
                <Icon className="welcome-chip-icon" size={14} strokeWidth={2.2} aria-hidden="true" />
                {translatedText}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function RealtimeVoiceOverlay({
  turns,
  workGroups,
  brand,
}: {
  turns: VoiceTurn[];
  workGroups: VoiceWorkGroup[];
  brand: AssistantBrand;
}) {
  useFilePreviewChips();
  const stopVoiceWork = (group: VoiceWorkGroup) => {
    if (!group.voiceTurnId) return;
    const interruptUrl = group.slug && group.sessionId
      ? `/api/session/${encodeURIComponent(group.slug)}/${encodeURIComponent(group.sessionId)}/interrupt`
      : '/api/session/new/interrupt';
    void fetch(interruptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turnId: group.voiceTurnId }),
    }).catch(() => { });
  };
  const timeline = [
    ...turns.map((turn) => ({ kind: 'turn' as const, order: turn.order, turn })),
    ...workGroups.map((group) => ({ kind: 'work' as const, order: group.firstOrder, group })),
  ].sort((left, right) => left.order - right.order || (left.kind === 'turn' ? -1 : 1));

  return (
    <div className="realtime-voice-overlay" aria-live="polite">
      {timeline.map((entry) => {
        if (entry.kind === 'turn') {
          return (
            <VoiceTurnBubbles
              key={`voice-turn-${entry.turn.callId}-${entry.turn.role}-${entry.turn.seq}`}
              turns={[entry.turn]}
              assistantAvatar={<AssistantAvatar brand={brand} />}
            />
          );
        }

        const tools = entry.group.entries
          .filter((item): item is Extract<VoiceWorkEntry, { kind: 'tool' }> => item.kind === 'tool')
          .map((item) => item.tool);
        const lastToolIndex = entry.group.entries.reduce(
          (last, item, index) => item.kind === 'tool' ? index : last,
          -1,
        );
        return (
          <div
            key={`voice-work-${entry.group.callId}-${entry.group.id}`}
            className="msg assistant realtime-voice-work"
          >
            <AssistantAvatar brand={brand} />
            <div className="msg-inner">
              <div className="bubble">
                <VoiceWorkChip
                  toolUses={tools}
                  startedAt={entry.group.startedAt}
                  completedAt={entry.group.completedAt}
                  latestStep={entry.group.latestStep}
                  state={entry.group.workState}
                  onStop={entry.group.voiceTurnId && entry.group.status === 'streaming'
                    ? () => stopVoiceWork(entry.group)
                    : undefined}
                >
                  {entry.group.entries.map((item, index) => {
                    if (item.kind === 'tool') {
                      return (
                        <ToolUseView
                          key={item.key}
                          tool={item.tool}
                          live={entry.group.status === 'streaming' && index === lastToolIndex}
                        />
                      );
                    }
                    if (item.kind === 'thinking') {
                      return <ThinkingDisclosure key={item.key} text={item.text} streaming={entry.group.status === 'streaming' && index === entry.group.entries.length - 1} />;
                    }
                    return (
                      <div key={item.key} className="turn-progress-item">
                        <span className="turn-progress-dot" aria-hidden="true" />
                        <div className="turn-progress-copy">{formatText(item.text, false, { streaming: entry.group.status === 'streaming' && index === entry.group.entries.length - 1 })}</div>
                      </div>
                    );
                  })}
                </VoiceWorkChip>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ChatBodyView({
  messages,
  loading,
  error,
  errorContent,
  errorContext,
  onSelfFixError,
  emptyText,
  hideEmptyState,
  welcome,
  welcomeContent,
  source,
  brand,
  onPickSuggestion,
  streaming,
  waiting,
  responding,
  onReviewChanges,
  onUndoChanges,
  onExportTurn,
  onForkTurn,
  onRewindTurn,
  keepTurnsExpanded,
  animateUserOrdinal,
  realtimeVoiceTurns = [],
  realtimeVoiceWorkGroups = [],
  messageIndexOffset = 0,
  userOrdinalOffset = 0,
  hasLaterMessages = false,
  readOnlyBeforeMessageIndex = 0,
  messageKey,
  mergedTurns,
  brainHistorySection,
  subagents,
  onViewSubagent,
}: {
  messages: ChatMessage[] | null;
  loading: boolean;
  error: string | null;
  errorContent?: ReactNode;
  errorContext?: Partial<FixableErrorContext> | null;
  onSelfFixError?: (signal: AbortSignal) => Promise<string | void>;
  emptyText?: string;
  hideEmptyState?: boolean;
  welcome?: boolean;
  welcomeContent?: ReactNode;
  source: Source;
  brand: AssistantBrand;
  onPickSuggestion?: (text: string) => void;
  streaming?: boolean;
  /** Explicit active-tail wait state. Undefined preserves legacy streaming semantics. */
  waiting?: boolean;
  responding?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  onExportTurn?: (turnIndex: number, userTimestamp?: string | number) => void;
  onForkTurn?: (cutoff: SessionForkMessageCutoff) => void;
  onRewindTurn?: (target: SessionRewindTarget) => Promise<void> | void;
  keepTurnsExpanded?: boolean;
  animateUserOrdinal?: number;
  realtimeVoiceTurns?: VoiceTurn[];
  realtimeVoiceWorkGroups?: VoiceWorkGroup[];
  messageIndexOffset?: number;
  userOrdinalOffset?: number;
  hasLaterMessages?: boolean;
  readOnlyBeforeMessageIndex?: number;
  messageKey?: (message: ChatMessage, globalIndex: number) => string;
  mergedTurns?: readonly MergedTurnsBlockData[];
  brainHistorySection?: 'history' | 'tail';
  subagents?: readonly SubagentRef[];
  onViewSubagent?: (agent: SubagentRef) => void;
}) {
  const t = useTranslations('chat');
  const perspective = usePerspectiveAvatar();
  const brainRows = brainHistorySection ? perspective?.history?.[brainHistorySection] : undefined;
  const brainDividers = (index: number) => (brainRows?.get(index === (messages?.length ?? 0) ? -1 : index) || []).map(event => <BrainChangeDivider key={`brain-${event.eventId}`} event={event} brand={brand} />);
  const brainError = brainHistorySection === 'history' && perspective?.historyError
    ? <div key="brain-history-error" className="transcript-warning" role="status">{perspective.historyError}</div> : null;
  useFilePreviewChips();
  const hasRealtimeOverlay = realtimeVoiceTurns.length > 0 || realtimeVoiceWorkGroups.length > 0;
  const standaloneRealtimeOverlay = hasRealtimeOverlay
    ? <RealtimeVoiceOverlay turns={realtimeVoiceTurns} workGroups={realtimeVoiceWorkGroups} brand={brand} />
    : null;
  if (loading) return <><div className="loading">{t('loadingChat')}</div>{standaloneRealtimeOverlay}</>;
  if (errorContent) return <>{errorContent}{standaloneRealtimeOverlay}</>;
  if (error && errorContext?.code === FOLDER_ACCESS_DENIED_CODE) {
    return <><FolderAccessErrorCard cwd={errorContext.cwd} message={error} />{standaloneRealtimeOverlay}</>;
  }
  if (error && (isNetworkUnavailableCode(errorContext?.code) || isNetworkUnavailableMessage(error))) {
    return <><NetworkErrorCard />{standaloneRealtimeOverlay}</>;
  }
  if (error) {
    return (
      <>
        <FixableErrorBlock
          message={error}
          provider={errorContext?.provider}
          context={errorContext}
          onSelfFix={onSelfFixError}
          className="chat-fixable-error"
        />
        {standaloneRealtimeOverlay}
      </>
    );
  }
  if (messages === null) return <><div className="empty">{t('pickSessionToView')}</div>{standaloneRealtimeOverlay}</>;
  if (!messages.length) {
    if (welcome) {
      return (
        <>
          {welcomeContent}
          <WelcomeHero source={source} onPick={onPickSuggestion} />
          {standaloneRealtimeOverlay}
          {brainDividers(0)}{brainError}
        </>
      );
    }
    if (brainRows?.size || brainError) return <>{standaloneRealtimeOverlay}{brainDividers(0)}{brainError}</>;
    if (hideEmptyState) return standaloneRealtimeOverlay;
    return hasRealtimeOverlay
      ? standaloneRealtimeOverlay
      : <div className="empty">{emptyText ?? t('noMessagesFound')}</div>;
  }

  const rows: ReactNode[] = [];
  const subagentAnswerFallbacks = parentSubagentAnswerFallbacks(messages, subagents || []);
  const overlayBuckets = new Map<number, { turns: VoiceTurn[]; workGroups: VoiceWorkGroup[] }>();
  const bucketAt = (index: number) => {
    const existing = overlayBuckets.get(index);
    if (existing) return existing;
    const created = { turns: [] as VoiceTurn[], workGroups: [] as VoiceWorkGroup[] };
    overlayBuckets.set(index, created);
    return created;
  };
  for (const turn of realtimeVoiceTurns) {
    bucketAt(turn.archiveTimestamp !== undefined
      ? savedVoiceInsertionIndex(messages, turn.archiveTimestamp)
      : turn.spokenAt !== undefined
        ? liveVoiceInsertionIndex(messages, turn.role, turn.spokenAt)
        : realtimeVoiceOverlayInsertionIndex(messages, turn.order)).turns.push(turn);
  }
  for (const group of realtimeVoiceWorkGroups) {
    bucketAt(realtimeVoiceOverlayInsertionIndex(messages, group.firstOrder)).workGroups.push(group);
  }
  const appendRealtimeOverlay = (index: number) => {
    const bucket = overlayBuckets.get(index);
    if (!bucket) return;
    rows.push(
      <RealtimeVoiceOverlay
        key={`realtime-overlay-${messageIndexOffset + index}`}
        turns={bucket.turns}
        workGroups={bucket.workGroups}
        brand={brand}
      />,
    );
  };
  const mergedPlacement = mergedTurns?.length ? mergedTurnsPlacement(messages, mergedTurns) : null;
  const appendMergedTurns = (index: number) => {
    for (const block of mergedPlacement?.get(index) || []) rows.push(<MergedTurnsBlock key={`merged-${block.key}`} block={block} />);
  };
  let userOrdinal = userOrdinalOffset;
  let currentUserTimestamp: string | number | undefined;
  // The newest assistant group seen so far; a rewind keeps history through it.
  let previousTurnStart: number | null = null;
  // A session whose only message is rewound restarts as a fresh draft.
  const singleUserMessage = messageIndexOffset === 0 && !hasLaterMessages
    && messages.filter((message) => message.role === 'user').length === 1;
  for (let i = 0; i < messages.length;) {
    appendRealtimeOverlay(i);
    appendMergedTurns(i);
    rows.push(...brainDividers(i));
    const msg = messages[i];
    const globalMessageIndex = messageIndexOffset + i;
    const rowHistoryKey = messageKey?.(msg, globalMessageIndex);
    if (msg.phase === 'turn_interrupted') {
      rows.push(<InterruptedTurnNotice key={`turn-interrupted-${rowHistoryKey || globalMessageIndex}`} text={t('responseInterruptedBeforeFinal')} />);
      previousTurnStart = globalMessageIndex;
      i += 1;
      continue;
    }
    if (msg.role !== 'assistant') {
      const turnIndex = userOrdinal;
      currentUserTimestamp = msg.timestamp;
      const rewindPrompt = onRewindTurn ? visibleMessageText(msg).trim() : '';
      // An in-place rewind must leave at least one completed turn of this
      // session's own provider transcript: not the first message (unless it is
      // the only one, which restarts the session), and not the first one after
      // inherited fork rows. A page starting on a user row has no known
      // previous turn, so it offers no rewind until older rows load.
      const rewindable = !!rewindPrompt && globalMessageIndex >= readOnlyBeforeMessageIndex
        && (previousTurnStart !== null
          ? previousTurnStart >= readOnlyBeforeMessageIndex
          : globalMessageIndex === 0 && singleUserMessage);
      const rewindAction = onRewindTurn && rewindable
        ? <RewindToHereButton message={msg} kind={previousTurnStart !== null ? 'rewind' : 'restart'} prompt={rewindPrompt} onRewind={onRewindTurn} />
        : undefined;
      rows.push(
        <MessageRow
          key={rowHistoryKey || `message-${globalMessageIndex}`}
          msg={msg}
          messageIndex={globalMessageIndex}
          historyKey={rowHistoryKey}
          brand={brand}
          animateArrival={animateUserOrdinal === userOrdinal}
          onReviewChanges={onReviewChanges}
          onUndoChanges={onUndoChanges}
          onExport={onExportTurn && globalMessageIndex >= readOnlyBeforeMessageIndex ? () => onExportTurn(turnIndex, msg.timestamp) : undefined}
          rewindAction={rewindAction}
        />,
      );
      userOrdinal += 1;
      i += 1;
      continue;
    }

    let end = i;
    let firstTurnSourceIndex = -1;
    const turn: ChatMessage[] = [];
    // Source index of each visible entry: skipped coordination events leave gaps,
    // so `i + offset` would point at the wrong message.
    const turnSourceIndexes: number[] = [];
    while (
      end < messages.length
      && messages[end].role === 'assistant'
      && messages[end].phase !== 'turn_interrupted'
      && (end === i || !overlayBuckets.has(end))
    ) {
      const sourceMessage = messages[end];
      const visibleMessage = sourceMessage.subagentEvent
        ? subagentAnswerFallbacks.get(end)
        : sourceMessage;
      if (visibleMessage) {
        if (firstTurnSourceIndex < 0) firstTurnSourceIndex = end;
        turn.push(visibleMessage);
        turnSourceIndexes.push(end);
      }
      end += 1;
    }
    // Provider-owned sub-agent coordination belongs in Team/child surfaces. It
    // is invisible here and must not split one parent turn into several
    // standalone `Worked for…` rows. A delivered child fallback remains visible
    // at its exact source position through `subagentAnswerFallbacks` above.
    if (!turn.length) {
      i = end;
      continue;
    }
    const isActiveTurn = !!responding && !hasLaterMessages && end === messages.length;
    const voiceToolCount = turn.reduce((count, message) => count + (message.toolUses || [])
      .filter((tool) => !(tool.name === 'AskUserQuestion' && parseAskQuestions(tool.input))).length, 0);
    const shouldCollapseVoiceWork = voiceToolCount > 0
      && turn.some((message) => message.voice === true)
      && !turn.some((message) => message.schedule);
    const shouldCollapse = !isActiveTurn && !keepTurnsExpanded && shouldCollapseAssistantTurn(turn);
    // Live prose stays chronological and visible; each tool owns its own
    // collapsed details. Completion switches to the outer work disclosure.
    const shouldCollapseActive = isActiveTurn && !keepTurnsExpanded && !turn.some((message) => message.schedule);
    const assistantTurnIndex = userOrdinal - 1;
    const turnSourceIndex = firstTurnSourceIndex >= 0 ? firstTurnSourceIndex : i;
    const globalTurnStart = messageIndexOffset + turnSourceIndex;
    const turnHistoryKey = messageKey?.(messages[turnSourceIndex], globalTurnStart);
    const turnStartedAt = currentUserTimestamp ?? turn[0]?.timestamp;
    const exportAssistantTurn = onExportTurn && assistantTurnIndex >= 0 && globalTurnStart >= readOnlyBeforeMessageIndex
      ? () => onExportTurn(assistantTurnIndex, currentUserTimestamp)
      : undefined;
    previousTurnStart = globalTurnStart;
    const forkAction = onForkTurn && !isActiveTurn && globalTurnStart >= readOnlyBeforeMessageIndex
      ? <ForkFromHereButton message={turn.findLast(message => message.text.trim()) ?? turn[turn.length - 1]} onFork={onForkTurn} />
      : undefined;

    if (shouldCollapseVoiceWork) {
      rows.push(
        <VoiceAssistantTurnRow
          key={turnHistoryKey || `voice-assistant-turn-${globalTurnStart}`}
          messages={turn}
          messageIndex={globalTurnStart}
          historyKey={turnHistoryKey}
          brand={brand}
          turnStartedAt={turnStartedAt}
          active={isActiveTurn}
          onReviewChanges={onReviewChanges}
          onUndoChanges={onUndoChanges}
          showModel={isCliComposerSource(source)}
          onExport={exportAssistantTurn}
          forkAction={forkAction}
        />,
      );
    } else if (shouldCollapseActive) {
      rows.push(
        <ActiveTurnRow
          key={turnHistoryKey || `active-assistant-turn-${globalTurnStart}`}
          messages={turn}
          messageIndex={globalTurnStart}
          historyKey={turnHistoryKey}
          brand={brand}
          turnStartedAt={turnStartedAt}
          streaming={!!streaming}
          waiting={waiting}
          onReviewChanges={onReviewChanges}
          onUndoChanges={onUndoChanges}
          onExport={exportAssistantTurn}
        />,
      );
    } else if (shouldCollapse) {
      rows.push(
        <AssistantTurnRow
          key={turnHistoryKey || `assistant-turn-${globalTurnStart}`}
          messages={turn}
          messageIndex={globalTurnStart}
          historyKey={turnHistoryKey}
          brand={brand}
          turnStartedAt={turnStartedAt}
          onReviewChanges={onReviewChanges}
          onUndoChanges={onUndoChanges}
          showModel={isCliComposerSource(source)}
          onExport={exportAssistantTurn}
          forkAction={forkAction}
        />,
      );
    } else {
      const completedModels = isCliComposerSource(source) && !isActiveTurn
        ? assistantTurnModels(turn)
        : [];
      const completedSpeakOffset = isActiveTurn
        ? -1
        : turn.findLastIndex((message) => message.text.trim().length > 0);
      turn.forEach((turnMessage, offset) => {
        const messageIndex = turnSourceIndexes[offset];
        const globalAssistantIndex = messageIndexOffset + messageIndex;
        const assistantHistoryKey = messageKey?.(turnMessage, globalAssistantIndex);
        rows.push(
          <MessageRow
            key={assistantHistoryKey || `message-${globalAssistantIndex}`}
            msg={turnMessage}
            messageIndex={globalAssistantIndex}
            historyKey={assistantHistoryKey}
            brand={brand}
            turnStartedAt={turnStartedAt}
            streaming={!!streaming && isActiveTurn && offset === turn.length - 1 && !turnMessage.toolUses?.length}
            waiting={!!waiting
              && isActiveTurn
              && offset === turn.length - 1
              && !turnMessage.toolUses?.some((tool) => tool.name === 'AskUserQuestion' && !!parseAskQuestions(tool.input))}
            liveTool={isActiveTurn && offset === turn.length - 1}
            turnModels={offset === turn.length - 1 ? completedModels : undefined}
            onReviewChanges={onReviewChanges}
            onUndoChanges={onUndoChanges}
            onExport={offset === turn.length - 1 ? exportAssistantTurn : undefined}
            forkAction={offset === turn.length - 1 ? forkAction : undefined}
            speakCompletedAssistant={offset === completedSpeakOffset}
          />,
        );
      });
    }

    i = end;
  }
  appendRealtimeOverlay(messages.length);
  appendMergedTurns(messages.length);
  rows.push(...brainDividers(messages.length));
  if (brainError) rows.push(brainError);

  return <>{rows}</>;
}

/**
 * Memoized transcript list. Parent re-renders (voice overlay, approval state,
 * theme, provider status) no longer re-run the O(n) turn-grouping loop when
 * messages and flags are unchanged. Callbacks compared by identity, so every
 * inline closure passed as a prop must stay hoisted behind useCallback /
 * useMemo at the call site — see ActiveTurnTail's exportTurn and ChatShell's
 * pickSuggestion.
 */
export const ChatBody = memo(function ChatBody(props: Parameters<typeof ChatBodyView>[0]) {
  return <ChatGptMarkupContext.Provider value={props.source === 'chatgpt'}><ChatBodyView {...props} /></ChatGptMarkupContext.Provider>;
});
ChatBody.displayName = 'ChatBody';

export default ChatBody;
