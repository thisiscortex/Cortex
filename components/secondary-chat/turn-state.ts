import { applySessionStreamEvent, type SessionStreamState } from '@/lib/session-stream-reducer';
import type { SessionStreamEvent } from '@/lib/session-stream-events';

export function applySecondaryTurnEvent(state: SessionStreamState, event: SessionStreamEvent, url: string): SessionStreamState {
  if (event.type === 'user_message' && typeof event.text === 'string' && typeof event.timestamp === 'string') {
    return { ...state, userMessage: { text: event.text, timestamp: event.timestamp } };
  }
  if (event.type === 'approval_resolved') {
    return state.pendingApproval?.id === event.id ? { ...state, pendingApproval: null } : state;
  }
  // Provider done is an iteration boundary inside a goal request.
  const continuation = state.terminal.kind === 'done'
    && ['message', 'delta', 'thinking', 'tool', 'approval', 'goal'].includes(event.type);
  const next = applySessionStreamEvent(continuation ? { ...state, terminal: { kind: 'active' } } : state, event, url).state;
  if (next.terminal.kind === 'auth_required' && 'error' in event && typeof event.error === 'string') {
    next.terminal = { ...next.terminal, message: event.error };
  }
  return ['done', 'stopped', 'error', 'auth_required'].includes(event.type) ? { ...next, pendingApproval: null } : next;
}

export function secondaryTurnError(state: SessionStreamState | null): string | null {
  const terminal = state?.terminal;
  return terminal?.kind === 'error' ? terminal.error : terminal?.kind === 'auth_required'
    ? terminal.message || 'Sign in is required before this session can continue.' : null;
}
