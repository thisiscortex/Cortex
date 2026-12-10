'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { NotificationPermissionDialog } from './NotificationPermissionDialog';
import { useNotificationPermissionState } from './useNotificationPermissionState';

/** Onboarding reads native authorization; only Allow initiates an OS request. */
export function useTaskNotificationPermissionOnboarding(): ReactNode {
  const { status, busy, error, action } = useNotificationPermissionState();
  const prompt = status?.prompt;
  // Onboarding opens itself only while no choice has been made in this app
  // version, so an action taken in Settings never raises it over Settings.
  // Once open it stays open, so the outcome of acting in it — including an
  // Allow the OS cannot confirm — is shown in place. A main process that
  // predates `autoPrompt` keeps the previous prompt-driven behavior.
  const autoPrompt = status ? (status.autoPrompt ?? (status.prompt !== 'none')) : false;
  const [open, setOpen] = useState(false);
  useEffect(() => { if (autoPrompt) setOpen(true); }, [autoPrompt]);
  useEffect(() => { if (open && (!prompt || prompt === 'none')) setOpen(false); }, [open, prompt]);
  if (!open || !prompt || prompt === 'none') return null;
  return <NotificationPermissionDialog
    prompt={prompt} busy={busy} error={error}
    onAllow={() => void action('allow')}
    onNotNow={() => void action('notNow')}
    onOpenSettings={() => void action('settings')}
  />;
}
