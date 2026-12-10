export const DOPAMINE_MOBILE_LINK_OPEN_EVENT = 'w3i:dopamine-mobile-link:open';
export const PAIRING_URI_PREFIX = 'w3i-dopamine://';

export type CameraGrant = 'granted' | 'denied';

interface DopamineMobileLinkBridge {
  beginCamera?: () => Promise<CameraGrant>;
  endCamera?: () => Promise<unknown>;
}

// The bridge exists only in the W3I desktop build (products/w3i/preload-extensions.js).
export function dopamineMobileLinkBridge(): DopamineMobileLinkBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { claudeSessions?: { dopamineMobileLink?: DopamineMobileLinkBridge } })
    .claudeSessions?.dopamineMobileLink;
}

/** Sidebar entry action: asks the host component to show the pairing dialog. */
export function openDopamineMobileLink(): Promise<void> {
  window.dispatchEvent(new CustomEvent(DOPAMINE_MOBILE_LINK_OPEN_EVENT));
  return Promise.resolve();
}
