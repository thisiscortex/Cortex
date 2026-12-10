/** Decimal megabytes, the unit the prompt quotes ("~219 MB"). */
export function formatMegabytes(bytes: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(bytes / 1e6));
}

export function formatPercent(done: number, total: number): number {
  if (!total || done <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}
