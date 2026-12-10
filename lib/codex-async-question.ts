/** Marks a question whose Codex turn keeps running while it waits for the answer. */
export function isCodexAsyncQuestionInput(input: unknown): boolean {
  return !!input && typeof input === 'object' && (input as { delivery?: unknown }).delivery === 'async';
}
