import { replyEntryKey } from '../selection/replyEntryKey';
import { parseReplyPrefix, replyDisplayText } from '@/lib/selection-reply-format';
import { ReplyQuoteChip } from '../selection-reply/ReplyQuoteChip';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useStableHistoryArray } from '../history/useStableHistoryArray';
import type { ChatMessage } from '@/lib/types';
import type { AssistantBrand } from '../types';
import { assistantTurnModels } from '@/lib/turn-model';
import { useFilePreviewChips } from '../../file-preview/useFilePreviewChips';
import { formatText } from '../../format';
import MarkdownMessage from '../../markdown/MarkdownMessage';
import UserMarkdownMessage from '../../markdown/UserMarkdownMessage';
import { AssistantAvatar } from '../primitives/AssistantAvatar';
import { MessageFileChips } from '../primitives/MessageFileChips';
import { StreamingDots } from '../primitives/ThinkingBubble';
import { CopyMessageButton } from '../primitives/CopyMessageButton';
import { SpeakMessageButton } from '../primitives/SpeakMessageButton';
import { MessageUsageMeta, aggregateMessageUsage } from '../primitives/MessageUsageMeta';
import { ScheduleCard } from './ScheduleCard';
import { ImageResultGallery } from './ImageResultGallery';
import { ToolUseView, McpUiFrame } from './ToolInvocationBlock';
import { AskQuestionSummary, parseAskQuestions } from './AskQuestionModal';
import {
  MessageImageView,
  ThinkingDisclosure,
  TurnActivityDisclosure,
  TurnModelMeta,
  assistantTurnActivity,
  assistantTurnContent,
  visibleMessageText,
  type TurnActivityEntry,
} from './TurnActivityDisclosure';
import VoiceWorkChip from '../../VoiceWorkChip';
import { Download, Mic, User } from 'lucide-react';
import ReasoningText from '../work/ReasoningText';
import MessageChangesCard from '../../git-review/MessageChangesCard';
import MessageHtmlArtifact from '../../web-artifacts/LatestHtmlArtifact';

import { VoiceAvatar } from '../../voice-history/VoiceAvatar';

export { MessageChangesCard };

function mcpUiLabel(ui: NonNullable<ChatMessage['toolUses']>[number]['ui'], fallback: string): string {
  if (!ui) return fallback;
  const match = /^ui:\/\/([\w.-]+)(?:\/([\w.-]+))?/.exec(ui.uri);
  if (!match) return fallback;
  return match[2] ? `${match[1]} · ${match[2]}` : match[1];
}

export function MessageMeta({
  timestamp,
  copyText,
  speakId,
  speakText,
  onExport,
  forkAction,
  rewindAction,
}: {
  timestamp?: string | number;
  copyText?: string;
  speakId?: string;
  speakText?: string;
  onExport?: () => void;
  forkAction?: ReactNode;
  rewindAction?: ReactNode;
}) {
  const t = useTranslations('chat');
  return (
    <div className="msg-meta">
      <span className="msg-time">{timestamp ? new Date(timestamp).toLocaleString() : ''}</span>
      {speakId && speakText?.trim() ? <SpeakMessageButton id={speakId} text={speakText} /> : null}
      {copyText?.trim() ? <CopyMessageButton text={copyText} /> : null}
      {onExport ? (
        <button
          type="button"
          className="msg-export-btn"
          onClick={onExport}
          aria-label={t('exportThisTurn')}
          title={t('exportThisTurn')}
        >
          <Download size={15} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
      {forkAction}
      {rewindAction}
    </div>
  );
}

function MessageRowView({
  msg,
  brand,
  streaming,
  waiting,
  liveTool,
  turnModels,
  animateArrival,
  onReviewChanges,
  onUndoChanges,
  onExport,
  forkAction,
  rewindAction,
  speakCompletedAssistant,
  messageIndex,
  historyKey,
  turnStartedAt,
}: {
  msg: ChatMessage;
  brand: AssistantBrand;
  streaming?: boolean;
  waiting?: boolean;
  liveTool?: boolean;
  turnModels?: string[];
  animateArrival?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  onExport?: () => void;
  forkAction?: ReactNode;
  rewindAction?: ReactNode;
  speakCompletedAssistant?: boolean;
  messageIndex?: number;
  historyKey?: string;
  turnStartedAt?: string | number;
}) {
  const ui = useTranslations('interfaceLabels');
  useFilePreviewChips();
  const models = useStableHistoryArray(turnModels || []);
  const visibleText = useMemo(() => visibleMessageText(msg), [msg]);
  const parsedReply = useMemo(() => msg.role === 'user' ? parseReplyPrefix(visibleText) : {replies: [], rest: visibleText}, [msg.role, visibleText]);
  // Indices and export handlers change on prepend; the expensive bubble does
  // not. Memoize only its content so metadata/actions always stay current.
  const bubble = useMemo(() => {
    return (
        <div className="bubble">
          {msg.thinking ? <ReasoningText text={msg.thinking} streaming={streaming} /> : null}
          {parsedReply.replies.map((reply, index) => <div key={index}><ReplyQuoteChip quote={reply.quote} /><UserMarkdownMessage text={reply.comment} streaming={streaming} /></div>)}
          {parsedReply.rest ? msg.role === 'user'
            ? <UserMarkdownMessage text={parsedReply.rest} streaming={streaming} />
            : <MarkdownMessage text={visibleText} streaming={streaming} identity={String(msg.transcriptItemId || msg.timestamp || historyKey || messageIndex)} /> : null}
          {msg.role === 'assistant' && msg.webArtifact ? <MessageHtmlArtifact artifact={msg.webArtifact} streaming={streaming} /> : null}
          {streaming || waiting ? <StreamingDots /> : null}
          {msg.images?.length ? (
            <div className="msg-images">
              {msg.images.map((img, i) => (
                <MessageImageView key={i} img={img} />
              ))}
            </div>
          ) : null}
          {msg.files?.length ? <MessageFileChips files={msg.files} /> : null}
          {msg.schedule ? <ScheduleCard schedule={msg.schedule} /> : null}
          {msg.toolUses?.map((t, i) => {
            const questions = t.name === 'AskUserQuestion' ? parseAskQuestions(t.input) : null;
            return questions
              ? <AskQuestionSummary key={i} questions={questions} />
              : <ToolUseView key={i} tool={t} compact live={liveTool && i === (msg.toolUses?.length ?? 0) - 1} />;
          })}
          {msg.changeSummary ? (
            <MessageChangesCard
              changes={msg.changeSummary}
              onReview={onReviewChanges}
              onUndo={onUndoChanges}
            />
          ) : null}
          {msg.role === 'assistant' && msg.usage ? <MessageUsageMeta usage={msg.usage} /> : null}
          {models.length ? <TurnModelMeta models={models} /> : null}
        </div>
    );
  }, [msg, visibleText, parsedReply, models, streaming, waiting, liveTool, onReviewChanges, onUndoChanges]);
  return (
    <div className={`msg ${msg.role}${animateArrival ? ' message-send-arrival' : ''}`} data-message-index={messageIndex} data-history-key={historyKey} data-entry-key={replyEntryKey(msg, historyKey)}>
      <VoiceAvatar voice={!!msg.voice} role={msg.role === 'user' ? 'user' : 'assistant'}>
      {msg.role === 'user' ? (
        <div className="avatar" aria-label={msg.voice ? ui('spokenUserMessage') : undefined}>
          {msg.voice
            ? <Mic size={14} strokeWidth={2.2} aria-hidden="true" />
            : <User size={14} strokeWidth={2.2} aria-hidden="true" />}
        </div>
      ) : (
        <AssistantAvatar brand={brand} turnStartedAt={turnStartedAt} />
      )}
      </VoiceAvatar>
      <div className="msg-inner">
        {bubble}
        <MessageMeta
          timestamp={msg.timestamp}
          copyText={streaming ? undefined : msg.role === 'user' ? replyDisplayText(visibleText) : visibleText}
          speakId={speakCompletedAssistant ? historyKey || `message:${messageIndex ?? 'unknown'}:${msg.timestamp ?? ''}` : undefined}
          speakText={speakCompletedAssistant && !streaming && msg.role === 'assistant' ? visibleText : undefined}
          onExport={onExport}
          forkAction={forkAction}
          rewindAction={streaming ? undefined : rewindAction}
        />
      </div>
    </div>
  );
}

function AssistantTurnRowView({
  messages,
  brand,
  onReviewChanges,
  onUndoChanges,
  showModel,
  onExport,
  forkAction,
  messageIndex,
  historyKey,
  turnStartedAt,
}: {
  messages: ChatMessage[];
  brand: AssistantBrand;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  showModel?: boolean;
  onExport?: () => void;
  forkAction?: ReactNode;
  messageIndex?: number;
  historyKey?: string;
  turnStartedAt?: string | number;
}) {
  useFilePreviewChips();
  const stableMessages = useStableHistoryArray(messages);
  const last = messages[messages.length - 1];
  const finalText = useMemo(() => assistantTurnContent(stableMessages).text, [stableMessages]);
  const bubble = useMemo(() => {
    const content = assistantTurnContent(stableMessages);
    const models = showModel ? assistantTurnModels(stableMessages) : [];
    return (
        <div className="bubble">
          <TurnActivityDisclosure
            messages={stableMessages}
            finalMessageIndex={content.finalMessageIndex}
            models={models}
          />
          {content.text ? <div className="assistant-turn-final"><MarkdownMessage text={content.text} identity={String(stableMessages[0]?.transcriptItemId || stableMessages[0]?.timestamp || turnStartedAt || historyKey || messageIndex)} /></div> : null}
          {last?.webArtifact ? <MessageHtmlArtifact artifact={last.webArtifact} /> : null}
          <ImageResultGallery images={content.images} />
          {content.questions.map((questions, i) => (
            <AskQuestionSummary key={i} questions={questions} />
          ))}
          {content.changes.map((changes) => (
            <MessageChangesCard
              key={changes.baselineId}
              changes={changes}
              onReview={onReviewChanges}
              onUndo={onUndoChanges}
            />
          ))}
        </div>
    );
  }, [stableMessages, showModel, onReviewChanges, onUndoChanges]);
  return (
    <div className="msg assistant" data-message-index={messageIndex} data-history-key={historyKey} data-entry-key={replyEntryKey(messages[0], historyKey)}>
      <VoiceAvatar voice={messages.some(message => !!message.voice && !!visibleMessageText(message).trim())} role="assistant">
        <AssistantAvatar brand={brand} turnStartedAt={turnStartedAt} />
      </VoiceAvatar>
      <div className="msg-inner">
        {bubble}
        <MessageMeta
          timestamp={last?.timestamp}
          copyText={finalText}
          speakId={historyKey || `assistant-turn:${messageIndex ?? 'unknown'}:${last?.timestamp ?? ''}`}
          speakText={finalText}
          onExport={onExport}
          forkAction={forkAction}
        />
      </div>
    </div>
  );
}

function VoiceAssistantTurnRowView({
  messages,
  brand,
  active,
  onReviewChanges,
  onUndoChanges,
  showModel,
  onExport,
  forkAction,
  messageIndex,
  historyKey,
  turnStartedAt,
}: {
  messages: ChatMessage[];
  brand: AssistantBrand;
  active?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  showModel?: boolean;
  onExport?: () => void;
  forkAction?: ReactNode;
  messageIndex?: number;
  historyKey?: string;
  turnStartedAt?: string | number;
}) {
  useFilePreviewChips();
  const content = assistantTurnContent(messages);
  const activity = assistantTurnActivity(messages, content.finalMessageIndex);
  const tools = activity.entries
    .filter((entry): entry is Extract<TurnActivityEntry, { type: 'tool' }> => entry.type === 'tool')
    .map((entry) => entry.tool);
  const lastToolIndex = activity.entries.reduce((last, entry, index) => entry.type === 'tool' ? index : last, -1);
  const usage = aggregateMessageUsage(messages);
  const models = showModel ? assistantTurnModels(messages) : [];
  const last = messages[messages.length - 1];

  return (
    <div className="msg assistant voice-assistant-turn" data-message-index={messageIndex} data-history-key={historyKey} data-entry-key={replyEntryKey(messages[0], historyKey)}>
      <VoiceAvatar voice={messages.some(message => !!message.voice && !!visibleMessageText(message).trim())} role="assistant">
        <AssistantAvatar brand={brand} turnStartedAt={turnStartedAt} />
      </VoiceAvatar>
      <div className="msg-inner">
        <div className="bubble">
          <VoiceWorkChip toolUses={tools} changeSummary={content.changes[0]}>
            {activity.entries.map((entry, index) => {
              if (entry.type === 'progress') {
                return (
                  <div key={`voice-progress-${index}`} className="turn-progress-item">
                    <span className="turn-progress-dot" aria-hidden="true" />
                    <div className="turn-progress-copy">{formatText(entry.text, false, { streaming: active && index === activity.entries.length - 1 })}</div>
                  </div>
                );
              }
              if (entry.type === 'thinking') {
                return <ThinkingDisclosure key={`voice-thinking-${index}`} text={entry.text} streaming={active && index === activity.entries.length - 1} />;
              }
              if (entry.type === 'tool') {
                return <ToolUseView key={`voice-tool-${index}`} tool={entry.tool} live={!!active && index === lastToolIndex} showUi={false} />;
              }
              return (
                <div key={`voice-images-${index}`} className="turn-activity-images">
                  {entry.images.map((image, imageIndex) => (
                    <MessageImageView key={`${image.name}-${imageIndex}`} img={image} />
                  ))}
                </div>
              );
            })}
          </VoiceWorkChip>
          {tools.filter((tool) => tool.ui).map((tool, index) => (
            <div key={`voice-ui-${index}`} className="turn-activity-ui">
              <div className="turn-activity-ui-label">{mcpUiLabel(tool.ui, tool.name)}</div>
              <McpUiFrame ui={tool.ui!} />
            </div>
          ))}
          {content.text ? <div className="assistant-turn-final"><MarkdownMessage text={content.text} streaming={active} identity={String(messages[0]?.transcriptItemId || messages[0]?.timestamp || turnStartedAt || historyKey || messageIndex)} /></div> : null}
          {last?.webArtifact ? <MessageHtmlArtifact artifact={last.webArtifact} streaming={active} /> : null}
          <ImageResultGallery images={content.images} />
          {content.questions.map((questions, index) => (
            <AskQuestionSummary key={index} questions={questions} />
          ))}
          {content.changes.map((changes) => (
            <MessageChangesCard
              key={changes.baselineId}
              changes={changes}
              onReview={onReviewChanges}
              onUndo={onUndoChanges}
            />
          ))}
          {usage ? <MessageUsageMeta usage={usage} /> : null}
          {models.length ? <TurnModelMeta models={models} /> : null}
        </div>
        <MessageMeta
          timestamp={last?.timestamp}
          copyText={active ? undefined : content.text}
          speakId={active ? undefined : historyKey || `voice-assistant-turn:${messageIndex ?? 'unknown'}:${last?.timestamp ?? ''}`}
          speakText={active ? undefined : content.text}
          onExport={onExport}
          forkAction={forkAction}
        />
      </div>
    </div>
  );
}

export const MessageRow = memo(MessageRowView);
MessageRow.displayName = 'MessageRow';
export const AssistantTurnRow = memo(AssistantTurnRowView);
AssistantTurnRow.displayName = 'AssistantTurnRow';
export const VoiceAssistantTurnRow = memo(VoiceAssistantTurnRowView);
VoiceAssistantTurnRow.displayName = 'VoiceAssistantTurnRow';

export default MessageRow;
