/**
 * "Open this dot's panel" requests. They come from an in-app toast (a window
 * event) or from a native notification click (Electron `dots:open`, buffered
 * by the preload until a subscriber exists).
 */

const OPEN_EVENT = 'cortex:dots-open';

interface DotsBridge {
  onOpen?: (callback: (dotId: string) => void) => () => void;
}

function bridge(): DotsBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { claudeSessions?: { dots?: DotsBridge } }).claudeSessions?.dots;
}

export function openDotPanel(dotId: string): void {
  window.dispatchEvent(new CustomEvent<string>(OPEN_EVENT, { detail: dotId }));
}

export function onDotPanelOpen(callback: (dotId: string) => void): () => void {
  const listener = (event: Event) => {
    const dotId = (event as CustomEvent<unknown>).detail;
    if (typeof dotId === 'string') callback(dotId);
  };
  window.addEventListener(OPEN_EVENT, listener);
  const stopNative = bridge()?.onOpen?.(callback);
  return () => {
    window.removeEventListener(OPEN_EVENT, listener);
    stopNative?.();
  };
}
