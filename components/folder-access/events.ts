/** Fired when a send was refused for folder access, so visible banners re-check. */
export const FOLDER_ACCESS_RECHECK_EVENT = 'cortex:folder-access-recheck';

export function requestFolderAccessRecheck(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(FOLDER_ACCESS_RECHECK_EVENT));
}
