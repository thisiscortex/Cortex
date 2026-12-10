import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '@/lib/paths';
import { CHAT_LOCK_SCHEMA_VERSION, type ChatLockPolicyRecord } from './types';

export const CHAT_LOCKS_DIR = path.join(STATE_DIR, 'chat-locks');
let policyCache: { at: number; policies: ChatLockPolicyRecord[] } | null = null;
const POLICY_CACHE_MS = 500;

export function invalidateChatLockPolicyCache(): void { policyCache = null; }

export function chatLockPolicyDir(lockId: string): string {
  if (!/^[a-f0-9]{32}$/.test(lockId)) throw new Error('Invalid chat lock id.');
  return path.join(CHAT_LOCKS_DIR, 'policies', lockId);
}

export function chatLockPolicyFile(lockId: string): string {
  return path.join(chatLockPolicyDir(lockId), 'public.json');
}

export function targetDigest(providerHomeKey: string, provider: string, sessionId: string): string {
  return crypto.createHash('sha256').update([providerHomeKey, provider, sessionId].join('\0')).digest('hex');
}

function validPolicy(value: unknown): value is ChatLockPolicyRecord {
  const row = value as ChatLockPolicyRecord;
  return !!row && typeof row === 'object' && row.schemaVersion === CHAT_LOCK_SCHEMA_VERSION
    && /^[a-f0-9]{32}$/.test(row.id) && Array.isArray(row.targetDigests)
    && typeof row.publicKeyPem === 'string' && !!row.generation;
}

export function readChatLockPolicy(lockId: string): ChatLockPolicyRecord | null {
  try {
    const value = JSON.parse(fs.readFileSync(chatLockPolicyFile(lockId), 'utf8'));
    return validPolicy(value) ? value : null;
  } catch { return null; }
}

export function listChatLockPolicies(): ChatLockPolicyRecord[] {
  if (policyCache && Date.now() - policyCache.at < POLICY_CACHE_MS) return policyCache.policies;
  let names: string[];
  try { names = fs.readdirSync(path.join(CHAT_LOCKS_DIR, 'policies')); } catch { policyCache = { at: Date.now(), policies: [] }; return []; }
  const policies = names.flatMap((name) => {
    const policy = readChatLockPolicy(name);
    return policy ? [policy] : [];
  });
  policyCache = { at: Date.now(), policies };
  return policies;
}

export function writeChatLockPolicy(policy: ChatLockPolicyRecord): void {
  const directory = chatLockPolicyDir(policy.id);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.public.${crypto.randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, chatLockPolicyFile(policy.id));
  try { fs.chmodSync(chatLockPolicyFile(policy.id), 0o600); } catch {}
  invalidateChatLockPolicyCache();
}

export function findChatLockPolicyByDigest(digest: string): ChatLockPolicyRecord | null {
  return listChatLockPolicies().find((policy) => policy.targetDigests.includes(digest)) || null;
}
