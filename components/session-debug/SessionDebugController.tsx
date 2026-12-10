'use client';

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { SessionDebugContext } from './SessionDebugContext';
import SessionDebugPanel from './SessionDebugPanel';

export const DEBUG_CLICKS_TO_OPEN = 5;
const BURST_WINDOW_MS = 1500;

/** Opens the session debug view after five quick clicks on an assistant avatar. */
export default function SessionDebugController({ sessionId, children }: { sessionId?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const burst = useRef({ count: 0, last: 0 });

  const registerClick = useCallback(() => {
    const now = Date.now();
    const b = burst.current;
    b.count = now - b.last > BURST_WINDOW_MS ? 1 : b.count + 1;
    b.last = now;
    const position = b.count;
    if (position >= DEBUG_CLICKS_TO_OPEN) {
      b.count = 0;
      setOpen(true);
    }
    return position;
  }, []);

  const value = useMemo(() => ({ registerClick }), [registerClick]);
  return (
    <SessionDebugContext.Provider value={value}>
      {children}
      {open && <SessionDebugPanel sessionId={sessionId} onClose={() => setOpen(false)} />}
    </SessionDebugContext.Provider>
  );
}
