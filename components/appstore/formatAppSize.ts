const APP_SIZE_UNITS = ['KB', 'MB', 'GB', 'TB', 'PB'] as const;

/** Format an exact byte total for Store cards, including multi-gigabyte apps. */
export function formatAppSize(bytes: number, locales?: Intl.LocalesArgument): string {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit += 1;
  } while (value >= 1024 && unit < APP_SIZE_UNITS.length - 1);
  return `${new Intl.NumberFormat(locales, { maximumFractionDigits: 1 }).format(value)} ${APP_SIZE_UNITS[unit]}`;
}
