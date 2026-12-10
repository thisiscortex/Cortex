import type { EngineKind } from '@/lib/engines/types';

export type ChatLockState = 'sealing' | 'sealed' | 'unlocked' | 'materialized' | 'pending_seal' | 'recovery_required';
export interface ChatLockStatus {
  id: string;
  scope: 'session' | 'project';
  provider: EngineKind;
  protectionLevel: 'canonical' | 'strict';
  state: ChatLockState;
  targetCount: number;
  touchIdEnabled: boolean;
  autoLockMinutes: number;
  createdAt: string;
  updatedAt: string;
  unlockedTargets?: Array<{ provider: EngineKind; slug: string; sessionId: string; title: string }>;
  errorCode?: string;
}

export interface ChatLockBridge {
  status: () => Promise<ChatLockStatus[]>;
  capabilities: () => Promise<{ available: boolean; touchId: boolean }>;
  create: (input: { scope: 'session' | 'project'; provider: EngineKind; slug: string; sessionId?: string; pin: string; confirmPin: string; touchId: boolean; autoLockMinutes: number }) => Promise<ChatLockStatus>;
  unlockWithPin: (input: { lockId: string; pin: string }) => Promise<ChatLockStatus>;
  unlockWithTouchId: (input: { lockId: string }) => Promise<ChatLockStatus>;
  lockNow: (input: { lockId: string }) => Promise<ChatLockStatus>;
  remove: (input: { lockId: string; pin: string }) => Promise<{ ok: boolean }>;
  deleteEncrypted: (input: { lockId: string }) => Promise<{ ok: boolean }>;
  setFocused: (input: { lockId: string; focused: boolean }) => Promise<{ ok: boolean }>;
  onChanged: (callback: () => void) => () => void;
}

export interface ChatLockTarget {
  scope: 'session' | 'project';
  provider: EngineKind;
  slug: string;
  sessionId?: string;
  label: string;
  count?: number;
}
