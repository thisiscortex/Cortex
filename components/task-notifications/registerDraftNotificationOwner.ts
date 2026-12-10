/** The server-issued opaque notification id is separate from turn control ids. */
export function registerDraftNotificationOwner(event: unknown, key: string | null) {
  if (!event || typeof event !== 'object' || !('notificationId' in event) || typeof event.notificationId !== 'string' || !key) return;
  void window.claudeSessions?.taskNotifications?.ownDraft?.({ draftId: event.notificationId, key }).catch(() => {});
}
