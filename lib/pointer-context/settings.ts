/**
 * Per-session switch for the pointer_context tool. On by default in every
 * session ("auto"): sending only records the pointer position, and nothing is
 * captured unless the agent calls the tool. "off" is the user's opt-out; "on"
 * is an explicit opt-in kept for sessions that switched it back on.
 */
export type PointerContextMode = 'auto' | 'on' | 'off';

export const DEFAULT_POINTER_CONTEXT_MODE: PointerContextMode = 'auto';

export function isPointerContextMode(value: unknown): value is PointerContextMode {
  return value === 'auto' || value === 'on' || value === 'off';
}

export function normalizePointerContextMode(value: unknown): PointerContextMode {
  return isPointerContextMode(value) ? value : DEFAULT_POINTER_CONTEXT_MODE;
}

export function pointerContextEnabled(mode: PointerContextMode): boolean {
  return mode !== 'off';
}
