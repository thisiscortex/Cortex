'use client';

import { browserWorkspaceOwnerForSessionWorkbench, clearSessionWorkbench } from '@/lib/session-workbench';
import { useAppStore } from '@/lib/stores/app-store';
import { cancelSessionWorkbenchAdoption } from './adoptSessionWorkbenchResources';

/** Release process-local resources for one deleted conversation only. */
export async function cleanupSessionWorkbenchOwner(ownerKey: string): Promise<void> {
  if (!ownerKey) return;
  cancelSessionWorkbenchAdoption(ownerKey);
  clearSessionWorkbench(ownerKey);
  useAppStore.getState().clearFileViewerOwner(ownerKey);
  await Promise.all([
    fetch('/api/internal-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'stop', workspaceOwner: browserWorkspaceOwnerForSessionWorkbench(ownerKey),
      }),
    }).catch(() => undefined),
    closeTerminals(ownerKey),
  ]);
}

async function closeTerminals(ownerKey: string): Promise<void> {
  const terminal = (window.claudeSessions as unknown as {
    terminal?: { list: (owner: string) => Promise<Array<{ id: string }>>; kill: (id: string, owner: string) => Promise<boolean> };
  } | undefined)?.terminal;
  if (!terminal) return;
  const sessions = await terminal.list(ownerKey).catch(() => []);
  await Promise.all(sessions.map((session) => terminal.kill(session.id, ownerKey).catch(() => false)));
}
