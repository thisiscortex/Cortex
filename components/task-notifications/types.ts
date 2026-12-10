import type { EngineKind } from '@/lib/engines/types';
import type { ToastCorner } from './toastPlacement';

export type TaskNotificationKind = 'task_completed' | 'approval_required' | 'question_required' | 'app_alert' | 'dot_message';
export type TaskNotificationSoundId = 'none' | `builtin:${'chime' | 'pulse' | 'bell'}` | `custom:${string}`;

export interface TaskNotificationPreferences {
  schemaVersion: 2;
  whenFocused: 'off' | 'other-sessions' | 'all';
  focusedStyle: 'in-app' | 'system';
  kinds: Record<TaskNotificationKind, boolean>;
  sound: { id: TaskNotificationSoundId; volume: number };
  customSound: { fileId: string; displayName: string } | null;
  placement: ToastCorner;
  /** How long an app alert toast stays up, 4–30 s. */
  alertDurationSec: number;
  /** Whether apps may pick an alert's placement, sound and duration. */
  allowAppStyling: boolean;
}

export interface InAppTaskNotification {
  kind: TaskNotificationKind;
  providerLabel: string;
  label: string;
  body: string;
  activation: { type: 'durable'; provider: EngineKind; slug: string; sessionId: string }
    | { type: 'draft'; provider: EngineKind; draftId: string }
    /** `dot_message` only: opens that ChatGPT dot's panel. */
    | { type: 'dot'; dotId: string };
  pendingKind: 'approval' | 'question' | null;
  action?: { type: 'allow_once'; token: string };
  emittedAt: number;
  /** `app_alert` only: the app's own text; `label` is then the app's name. */
  alert?: { title: string; body: string };
  /** Resolved by Electron from the user's settings and any allowed app hints. */
  presentation?: { placement: ToastCorner; durationSec?: number };
  /** A sample shown from chat or voice; clicking it only dismisses it. */
  preview?: boolean;
}
