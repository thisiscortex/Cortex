/** Invalid or absent overrides retain the documented default. */
export function sessionCacheByteBudget(value: string | undefined, defaultMiB: number): number {
  const bytes = Number(value) * 1024 * 1024;
  return value?.trim() && Number.isSafeInteger(bytes) && bytes > 0
    ? bytes
    : defaultMiB * 1024 * 1024;
}
