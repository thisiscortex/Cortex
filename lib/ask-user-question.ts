import type { AskQuestion } from './types';

/**
 * Shared structural validation for the `AskUserQuestion` tool. It intentionally
 * returns only a boolean-equivalent parsed shape; callers must never use its
 * question/options content for logging or native-notification copy.
 */
export function parseAskUserQuestions(input: unknown): AskQuestion[] | null {
  if (!input || typeof input !== 'object') return null;
  const raw = (input as { questions?: unknown }).questions;
  if (!Array.isArray(raw)) return null;
  const questions: AskQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const question = item as Record<string, unknown>;
    const options = Array.isArray(question.options)
      ? question.options
        .filter((option): option is Record<string, unknown> => !!option && typeof option === 'object' && typeof option.label === 'string')
        .map((option) => ({
          label: String(option.label),
          description: typeof option.description === 'string' ? option.description : undefined,
        }))
      : [];
    if (typeof question.question !== 'string' || options.length === 0) continue;
    questions.push({
      question: question.question,
      header: typeof question.header === 'string' ? question.header : undefined,
      multiSelect: question.multiSelect === true,
      options,
    });
  }
  return questions.length ? questions : null;
}
