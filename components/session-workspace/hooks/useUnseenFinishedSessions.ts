'use client';

import { useEffect, useRef, useState } from 'react';
import { nextUnseenFinishedKeys } from '@/lib/session-activity';

const EMPTY_KEYS: ReadonlySet<string> = new Set();

function windowHasAttention(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();
}

/**
 * Sessions whose turn ended while the user was elsewhere. The open session only
 * counts as seen while the window has focus, so a turn that ends behind another
 * app keeps its dot until the user comes back.
 */
export function useUnseenFinishedSessions(
  observedSessionKeys: ReadonlySet<string>,
  viewedSessionKey: string | null,
): ReadonlySet<string> {
  const [unseen, setUnseen] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  const [attentive, setAttentive] = useState(windowHasAttention);
  const previousObserved = useRef(observedSessionKeys);

  useEffect(() => {
    const sync = () => setAttentive(windowHasAttention());
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener('blur', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  const seenKey = attentive ? viewedSessionKey : null;
  useEffect(() => {
    const previousWorking = previousObserved.current;
    previousObserved.current = observedSessionKeys;
    setUnseen((current) => nextUnseenFinishedKeys({ unseen: current, previousWorking, working: observedSessionKeys, seenKey }));
  }, [observedSessionKeys, seenKey]);

  return unseen;
}
