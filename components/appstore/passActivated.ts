// A purchase (or a successful "check payment") announces itself here so one host
// can celebrate it, whichever dialog or button confirmed it.
export const PASS_ACTIVATED_EVENT = 'cortex:pass-activated';

export type ActivatedPass = 'cortex' | 'builder';

export function announcePassActivated(pass: ActivatedPass): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ActivatedPass>(PASS_ACTIVATED_EVENT, { detail: pass }));
}

// A pass license removed in Settings. Hooks that hold a pass verdict re-read it.
export const PASS_REMOVED_EVENT = 'cortex:pass-removed';

export function announcePassRemoved(pass: ActivatedPass): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ActivatedPass>(PASS_REMOVED_EVENT, { detail: pass }));
}
