export type WindowsCallAudioRebootState = 'not_required' | 'pending' | 'verified' | 'unknown';

export interface WindowsCallAudioRebootStatus {
  status: WindowsCallAudioRebootState;
  /** A full Windows restart is required, or has not yet been verified. */
  required: boolean;
  message: string | null;
}

export const WINDOWS_CALL_AUDIO_REBOOT_MESSAGE =
  'Restart Windows before using Call Assistant. Choose Start > Power > Restart, then open Cortex.';

export const NO_WINDOWS_CALL_AUDIO_REBOOT: WindowsCallAudioRebootStatus = {
  status: 'not_required', required: false, message: null,
};
