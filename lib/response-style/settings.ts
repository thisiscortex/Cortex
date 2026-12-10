import { loadSettings, saveSettings } from '@/lib/settings';
import { readAppInstallState } from '@/lib/appstore/state';
import { findInstalledResponseStyle } from './discovery';
import { clearSessionResponseStyleReferences } from '@/lib/session-settings';
import type { ResponseStyleRef, ResponseStyleSettings } from './types';

export function responseStyleSettings(): ResponseStyleSettings {
  reconcileResponseStyleActivation();
  const defaultStyle = loadSettings().defaultResponseStyle;
  return {
    enabled: defaultStyle !== null,
    selectedStyleId: defaultStyle?.styleId ?? null,
    defaultStyle,
  };
}

export function setDefaultResponseStyle(style: ResponseStyleRef | null): ResponseStyleSettings {
  const current = loadSettings();
  saveSettings({ ...current, defaultResponseStyle: style, pendingResponseStyleActivation: null });
  return responseStyleSettings();
}

/** First installs intentionally select their declared installed style; updates retain a choice. */
export function queueResponseStyleActivation(style: ResponseStyleRef, isUpdate: boolean): void {
  if (isUpdate) return;
  const current = loadSettings();
  saveSettings({ ...current, pendingResponseStyleActivation: style });
}

export function reconcileResponseStyleActivation(): void {
  const current = loadSettings();
  const pending = current.pendingResponseStyleActivation;
  if (!pending || readAppInstallState(pending.appId).status !== 'installed' || !findInstalledResponseStyle(pending)) return;
  saveSettings({ ...current, defaultResponseStyle: pending, pendingResponseStyleActivation: null });
}

/** Removal clears only the removed default. Conversation Normal/off choices remain intentional. */
export function clearResponseStyleForApp(appId: string): void {
  const current = loadSettings();
  saveSettings({
    ...current,
    defaultResponseStyle: current.defaultResponseStyle?.appId === appId ? null : current.defaultResponseStyle,
    pendingResponseStyleActivation: current.pendingResponseStyleActivation?.appId === appId ? null : current.pendingResponseStyleActivation,
  });
  clearSessionResponseStyleReferences(appId);
}
