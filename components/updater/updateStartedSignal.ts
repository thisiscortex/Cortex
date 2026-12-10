const UPDATE_STARTED_CHANNEL = 'cortex-app-update-started';

/**
 * Tell every other same-origin window (the main window's update popup) that an
 * update was just started here, so it shows progress now instead of on its next
 * status poll.
 */
export function publishUpdateStarted(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(UPDATE_STARTED_CHANNEL);
    channel.postMessage('started');
    channel.close();
  } catch {
    // The poll still notices the update, just later.
  }
}

/** Calls `onStarted` when another window starts an update; returns the unsubscribe. */
export function subscribeUpdateStarted(onStarted: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  try {
    const channel = new BroadcastChannel(UPDATE_STARTED_CHANNEL);
    channel.onmessage = () => onStarted();
    return () => channel.close();
  } catch {
    return () => {};
  }
}
