import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { isCodexAsyncQuestionInput } from '@/lib/codex-async-question';
import type { AskQuestion, ChatMessage } from '@/lib/types';

export interface PendingQuestion {
  questions: AskQuestion[];
  signature: string;
  index: number;
  /** The provider keeps working after asking, so the answer can arrive mid-turn. */
  async: boolean;
}

/** The latest question no user message has answered yet. */
export function findPendingQuestion(messages: readonly ChatMessage[] | null | undefined): PendingQuestion | null {
  if (!messages?.length) return null;
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { lastUser = i; break; }
  }
  for (let i = messages.length - 1; i > lastUser; i--) {
    const message = messages[i];
    if (message.role !== 'assistant' || !message.toolUses?.length) continue;
    const tool = message.toolUses.find((candidate) => candidate.name === 'AskUserQuestion');
    if (!tool) continue;
    const questions = parseAskUserQuestions(tool.input);
    if (questions) {
      return {
        questions,
        signature: JSON.stringify(questions),
        index: i,
        async: isCodexAsyncQuestionInput(tool.input),
      };
    }
  }
  return null;
}

/** A blocking question waits for the turn to settle; an async one can be steered in now. */
export function isPendingQuestionVisible(input: {
  pending: PendingQuestion | null;
  dismissedSignature: string | null;
  transcriptResponding: boolean;
  canSteer: boolean;
}): boolean {
  const { pending, dismissedSignature, transcriptResponding, canSteer } = input;
  if (!pending || pending.signature === dismissedSignature) return false;
  return !transcriptResponding || (pending.async && canSteer);
}

/**
 * A blocking question ends the visible turn, so anything after it is hidden. An
 * async question leaves the agent working, and that work must stay visible.
 */
export function hidesMessagesAfterQuestion(message: ChatMessage): boolean {
  return message.role === 'assistant'
    && !!message.toolUses?.some((tool) => tool.name === 'AskUserQuestion'
      && !isCodexAsyncQuestionInput(tool.input)
      && !!parseAskUserQuestions(tool.input));
}
