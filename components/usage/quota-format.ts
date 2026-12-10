import type { UsageQuotaWindow as QuotaWindow } from '@/lib/usage/types';
import { QUOTA_RESET_SLACK_SECONDS } from '@/lib/usage/quota-windows';

export function isQuotaWindow(value?: QuotaWindow): value is QuotaWindow {
  return !!value && Number.isFinite(value.usedPercent);
}

export function formatTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatReset(resetsAt: number, now: number): string {
  if (!resetsAt) return '';
  const diff = resetsAt * 1000 - now;
  if (diff <= 0) return 'resetting';
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/**
 * True when a window's reset is further away than the window is long, which no provider
 * reports: the value or the clock it is compared with is wrong, so no countdown is shown.
 */
export function implausibleReset(window: QuotaWindow, now: number): boolean {
  return window.resetsAt > 0 && window.windowMinutes > 0
    && window.resetsAt * 1000 - now > (window.windowMinutes * 60 + QUOTA_RESET_SLACK_SECONDS) * 1000;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
