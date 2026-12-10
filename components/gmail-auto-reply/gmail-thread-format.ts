/** Display helpers shared by the Gmail thread group and its dialog. */

/** "2 min ago"-style label without pulling a date library into the sidebar. */
export function relativeTime(at: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function senderName(from: string | null) {
  if (!from) return '';
  const named = from.match(/^\s*"?([^"<]+?)"?\s*</)?.[1];
  return (named || from.replace(/[<>]/g, '')).trim();
}


/** "20:49" for today, "Nov 20, 15:36" for an earlier day, in the app's language. */
export function activityTime(at: number, locale: string, now = Date.now()) {
  const date = new Date(at);
  const today = date.toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(locale, today
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

/** The full date and time, for a tooltip. */
export function activityTimeFull(at: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));
}
