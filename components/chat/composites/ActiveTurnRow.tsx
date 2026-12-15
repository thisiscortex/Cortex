import { replyEntryKey } from '../selection/replyEntryKey';
import { memo, useMemo } from 'react';
import type { ChatMessage } from '@/lib/types';
import type { AssistantBrand } from '../types';
import { useFilePreviewChips } from '../../file-preview/useFilePreviewChips';
import { AssistantAvatar } from '../primitives/AssistantAvatar';
import { AskQuestionSummary, parseAskQuestions } from './AskQuestionModal';
import { ComputerUsePreview } from '../../computer-use/ComputerUsePreview';
import {
  TurnActivityDisclosure,
  assistantTurnContent,
} from './TurnActivityDisclosure';
import { MessageChangesCard, MessageMeta } from './MessageRow';

function ActiveTurnRowView({
  messages,
  brand,
  streaming,
  waiting,
  onReviewChanges,
  onUndoChanges,
  onExport,
  messageIndex,
  historyKey,
  turnStartedAt,
}: {
  messages: ChatMessage[];
  brand: AssistantBrand;
  streaming?: boolean;
  waiting?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  onExport?: () => void;
  messageIndex?: number;
  historyKey?: string;
  turnStartedAt?: string | number;
}) {
  useFilePreviewChips();
  const content = useMemo(() => assistantTurnContent(messages), [messages]);
  const last = messages[messages.length - 1];
  const latestIsQuestion = last?.toolUses?.some(
    (tool) => tool.name === 'AskUserQuestion' && !!parseAskQuestions(tool.input),
  ) === true;

  return (
    <div className="msg assistant active-turn" data-message-index={messageIndex} data-history-key={historyKey} data-entry-key={replyEntryKey(messages[0], historyKey)}>
      <AssistantAvatar brand={brand} turnStartedAt={turnStartedAt} />
      <div className="msg-inner">
        <div className="bubble">
          <ComputerUsePreview messages={messages} />
          <TurnActivityDisclosure
            messages={messages}
            finalMessageIndex={-1}
            live
            streaming={streaming}
            waiting={waiting === undefined ? undefined : waiting && !latestIsQuestion}
          />
          {/* MCP-UI pages render inside the live timeline, after the tool that returned them. */}
          {content.questions.map((questions, i) => (
            <AskQuestionSummary key={`active-question-${i}`} questions={questions} />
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
        <MessageMeta timestamp={last?.timestamp} onExport={onExport} />
      </div>
    </div>
  );
}

export const ActiveTurnRow = memo(ActiveTurnRowView);
ActiveTurnRow.displayName = 'ActiveTurnRow';

export default ActiveTurnRow;
