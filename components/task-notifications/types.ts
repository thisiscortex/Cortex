import type { EngineKind } from '@/lib/engines/types';

export type TaskNotificationKind = 'task_completed' | 'approval_required' | 'question_required' | 'dot_message';
export type TaskNotificationSoundId = 'none' | `builtin:${'chime' | 'pulse' | 'bell'}` | `custom:${string}`;

export interface TaskNotificationPreferences {
  schemaVersion: 2;
  whenFocused: 'off' | 'other-sessions' | 'all';
  focusedStyle: 'in-app' | 'system';
  kinds: Record<TaskNotificationKind, boolean>;
  sound: { id: TaskNotificationSoundId; volume: number };
  customSound: { fileId: string; displayName: string } | null;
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
}
