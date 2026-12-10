/** Compact elapsed time: `45s`, `3m 12s`, `1h 4m`. Empty when unknown. */
export function formatTaskDuration(startedAt: number | undefined, endedAt: number | undefined): string {
  if (!startedAt || !endedAt || endedAt < startedAt) return '';
  const seconds = Math.max(0, Math.round((endedAt - startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
