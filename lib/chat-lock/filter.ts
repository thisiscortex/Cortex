import crypto from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { findChatLockPolicyByDigest, targetDigest } from './store';
import { listChatLockPolicies } from './store';

function homeIdentity(provider: EngineKind): string {
  return `sch1_${crypto.createHash('sha256').update(`${provider}\0${sessionCatalogProviderHome(provider)}`, 'utf8').digest('base64url')}`;
}

export function isChatLockSessionProtected(provider: EngineKind, sessionId: string): boolean {
  if (!sessionId) return false;
  return !!findChatLockPolicyByDigest(targetDigest(homeIdentity(provider), provider, sessionId));
}

export function hasChatLockPolicies(): boolean { return listChatLockPolicies().length > 0; }
