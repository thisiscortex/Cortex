'use client';

import { useEffect, useRef } from 'react';
import { fetchVoiceProviderChoice, type VoiceCallProvider } from '@/lib/voice/claude-native/provider';

const POLL_MS = 1500;

/** Settings, the MCP tool or another window may change the default mid-call. */
export function useVoiceDefaultSwitch(
  calling: boolean,
  started: { current: VoiceCallProvider },
  onChange: (choice: VoiceCallProvider) => void,
) {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (!calling) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void fetchVoiceProviderChoice(started.current).then((choice) => {
        if (!stopped && choice !== started.current) latest.current(choice);
      });
    }, POLL_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [calling, started]);
}
