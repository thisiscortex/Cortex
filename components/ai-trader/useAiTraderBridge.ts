'use client';

import { useEffect, useReducer, useRef } from 'react';
import type { AiTraderBootstrap } from './types';

const BOOTSTRAP_TIMEOUT_MS = 90_000;

type State =
  | { phase: 'loading'; requestId: number }
  | { phase: 'ready'; requestId: number; value: AiTraderBootstrap }
  | { phase: 'error'; requestId: number; message: string };

type Action =
  | { type: 'start'; requestId: number }
  | { type: 'success'; requestId: number; value: AiTraderBootstrap }
  | { type: 'failure'; requestId: number; message: string };

function reducer(state: State, action: Action): State {
  if (action.type !== 'start' && action.requestId !== state.requestId) return state;
  if (action.type === 'start') return { phase: 'loading', requestId: action.requestId };
  if (action.type === 'success') return { phase: 'ready', requestId: action.requestId, value: action.value };
  return { phase: 'error', requestId: action.requestId, message: action.message };
}

export function useAiTraderBridge() {
  const sequence = useRef(0);
  const [state, dispatch] = useReducer(reducer, { phase: 'loading', requestId: 0 });

  const reload = async () => {
    const requestId = ++sequence.current;
    dispatch({ type: 'start', requestId });
    try {
      if (!window.cortexAiTrader) throw new Error('AI Trader requires the native Cortex desktop app.');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const value = await Promise.race([
          window.cortexAiTrader.getBootstrap(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(
              'AI Trader startup timed out. Retry once; if it repeats, restart the Cortex development app.',
            )), BOOTSTRAP_TIMEOUT_MS);
          }),
        ]);
        dispatch({ type: 'success', requestId, value });
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (error) {
      dispatch({ type: 'failure', requestId, message: error instanceof Error ? error.message : 'AI Trader could not start.' });
    }
  };

  useEffect(() => {
    // React Strict Mode replays effects in development. The sequence ref
    // survives that replay, preventing duplicate bootstrap IPC calls.
    if (sequence.current === 0) void reload();
  }, []);
  return { state, reload };
}
