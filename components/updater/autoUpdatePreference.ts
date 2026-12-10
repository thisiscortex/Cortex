export const AUTO_UPDATE_PREFERENCE_CHANGED = 'cortex-auto-update-preference-changed';

/** Notify same-origin windows only after the setting has been saved. */
export function publishAutoUpdatePreferenceChanged(): void {
  window.dispatchEvent(new Event(AUTO_UPDATE_PREFERENCE_CHANGED));
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(AUTO_UPDATE_PREFERENCE_CHANGED);
  channel.postMessage('changed');
  channel.close();
}
