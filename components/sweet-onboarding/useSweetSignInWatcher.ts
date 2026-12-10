import { useEffect, useRef } from 'react';
import { fetchSweetSignedIn } from './sweetOnboardingBridge';

const POLL_MS = 3_000;
const MAX_WATCH_MS = 10 * 60_000;

/**
 * While `active`, poll the side-effect-free sign-in probe and call
 * `onSignedIn` once when Sweet goes from signed out to signed in. Stops on
 * success, after ten minutes, or when `active` turns false.
 */
export function useSweetSignInWatcher(active: boolean, onSignedIn: () => void): void {
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const deadline = Date.now() + MAX_WATCH_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (controller.signal.aborted || Date.now() > deadline) return;
      const signedIn = await fetchSweetSignedIn(controller.signal).catch(() => false);
      if (controller.signal.aborted) return;
      if (signedIn) {
        onSignedInRef.current();
        return;
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    timer = setTimeout(() => void tick(), POLL_MS);
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [active]);
}
