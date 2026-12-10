import type { VoiceHistoryTurn } from '@/lib/voice/history-types';
import type { EngineKind } from '@/lib/engines/types';
import type { Conversation } from '@/lib/types';

export const CHAT_LOCK_SCHEMA_VERSION = 1 as const;
export type ChatLockState = 'sealing' | 'sealed' | 'unlocked' | 'materialized' | 'pending_seal' | 'recovery_required';
export type ChatLockScope = 'session' | 'project';
export type ChatLockProtectionLevel = 'canonical' | 'strict';

export interface ChatLockPrivateWrapper {
  readonly algorithm: 'aes-256-gcm+scrypt+device-v1';
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly ciphertext: string;
  readonly scrypt: { readonly N: number; readonly r: number; readonly p: number };
}

export interface ChatLockGeneration {
  readonly id: string;
  readonly wrappedDek: string;
  readonly manifestFile: string;
  readonly createdAt: string;
}

export interface ChatLockPolicyRecord {
  readonly schemaVersion: typeof CHAT_LOCK_SCHEMA_VERSION;
  readonly id: string;
  readonly scope: ChatLockScope;
  readonly provider: EngineKind;
  readonly protectionLevel: ChatLockProtectionLevel;
  readonly state: ChatLockState;
  readonly targetDigests: readonly string[];
  readonly publicKeyPem: string;
  readonly privateWrapper: ChatLockPrivateWrapper;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly generation: ChatLockGeneration | null;
  readonly touchIdEnabled: boolean;
  readonly autoLockMinutes: number;
  readonly errorCode?: string;
}

export interface ChatLockTargetIdentity {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
}

export interface ChatLockManifestFile {
  readonly id: string;
  readonly absolutePath: string;
  readonly containerFile: string;
  readonly mode: number;
  readonly mtimeMs: number;
  readonly size: number;
}

export interface ChatLockManifestTarget extends ChatLockTargetIdentity {
  readonly title: string;
  readonly mtime: number;
  readonly directories: readonly string[];
  readonly files: readonly ChatLockManifestFile[];
  readonly conversation?: Conversation;
  readonly voiceHistory?: readonly VoiceHistoryTurn[];
}

export interface ChatLockManifest {
  readonly schemaVersion: typeof CHAT_LOCK_SCHEMA_VERSION;
  readonly policyId: string;
  readonly generationId: string;
  readonly createdAt: string;
  readonly targets: readonly ChatLockManifestTarget[];
  readonly recoveryRaw?: boolean;
}

export interface ChatLockPublicStatus {
  readonly id: string;
  readonly scope: ChatLockScope;
  readonly provider: EngineKind;
  readonly protectionLevel: ChatLockProtectionLevel;
  readonly state: ChatLockState;
  readonly targetCount: number;
  readonly touchIdEnabled: boolean;
  readonly autoLockMinutes: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly unlockedTargets?: readonly (ChatLockTargetIdentity & { readonly title: string })[];
  readonly errorCode?: string;
}

export interface ChatLockCreateInput {
  readonly scope: ChatLockScope;
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId?: string;
  readonly publicKeyPem: string;
  readonly privateWrapper: ChatLockPrivateWrapper;
  readonly touchIdEnabled: boolean;
  readonly autoLockMinutes?: number;
}
