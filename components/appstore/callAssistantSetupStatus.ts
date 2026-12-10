import type { WindowsCallAudioRebootStatus } from '@/lib/call-assistant/windows-reboot-contract';

export interface CallAssistantSetupStatus {
  windowsReboot: WindowsCallAudioRebootStatus;
  restartRequired: boolean;
  restartMessage: string | null;
}

export function normalizeCallAssistantSetupStatus(raw: unknown): CallAssistantSetupStatus {
  if (!raw || typeof raw !== 'object') throw new Error('Could not verify Call Assistant setup.');
  const data = raw as Record<string, unknown>;
  const reboot = data.windowsReboot as WindowsCallAudioRebootStatus | undefined;
  if (!reboot || !['not_required', 'pending', 'verified', 'unknown'].includes(reboot.status)
    || reboot.required !== (reboot.status === 'pending' || reboot.status === 'unknown')
    || (reboot.message !== null && (typeof reboot.message !== 'string' || reboot.message.length > 1_000))
    || typeof data.restartRequired !== 'boolean'
    || (data.restartMessage !== null && (typeof data.restartMessage !== 'string' || data.restartMessage.length > 1_000))) {
    throw new Error('Could not verify Call Assistant setup.');
  }
  return { windowsReboot: reboot, restartRequired: data.restartRequired, restartMessage: data.restartMessage as string | null };
}
