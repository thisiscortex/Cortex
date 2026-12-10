export function loadStoredNumber(key: string, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  const value = Number(window.localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function saveStoredNumber(key: string, value: number) {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(key, String(Math.round(value))); } catch { /* storage is optional */ }
}

export function loadStoredBool(key: string, fallback: boolean): boolean {
  if (typeof window === 'undefined') return fallback;
  const value = window.localStorage.getItem(key);
  return value === null ? fallback : value === 'true';
}

export function saveStoredBool(key: string, value: boolean) {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(key, value ? 'true' : 'false'); } catch { /* storage is optional */ }
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
