import { forgetRealtimeContinuityForSession } from '@/lib/voice/realtime-continuity';
import { voiceHistoryFile, voiceHistoryHomeKey, readVoiceHistoryFile, replaceVoiceHistoryFile, validVoiceHistoryTurn } from '@/lib/voice/history-store';
import type { VoiceHistoryTurn } from '@/lib/voice/history-types';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { antigravityEngine } from '@/lib/engines/antigravity';
import { claudeEngine } from '@/lib/engines/claude';
import { codexEngine } from '@/lib/engines/codex';
import { grokEngine } from '@/lib/engines/grok';
import { kimiEngine } from '@/lib/engines/kimi';
import { localEngine } from '@/lib/engines/local';
import { metaEngine } from '@/lib/engines/meta';
import { invalidateCodexThreadNames } from '@/lib/engines/codex-thread-names';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { CONVERSATION_VAULTS_DIR, SESSION_FORKS_DIR } from '@/lib/paths';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { clearSubagentServerCaches } from '@/lib/subagents';
import { resolveChatLockBundle, type ResolvedChatLockBundle } from './artifacts';
import { decryptChatLockFile, decryptChatLockJson, encryptChatLockFile, encryptChatLockJson, randomDataKey, wrapDataKey } from './crypto';
import { chatLockPolicyDir, findChatLockPolicyByDigest, invalidateChatLockPolicyCache, listChatLockPolicies, readChatLockPolicy, targetDigest, writeChatLockPolicy } from './store';
import {
  CHAT_LOCK_SCHEMA_VERSION,
  type ChatLockCreateInput,
  type ChatLockManifest,
  type ChatLockManifestTarget,
  type ChatLockPolicyRecord,
  type ChatLockPublicStatus,
  type ChatLockTargetIdentity,
} from './types';
import { releaseHeldClaudeSession } from '@/lib/engines/claude-held-sessions';

const MAX_TARGETS = 500;
const MAX_FILES = 20_000;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;
const BASE_ENGINES: Record<EngineKind, Engine> = {
  claude: claudeEngine, codex: codexEngine, meta: metaEngine, local: localEngine,
  antigravity: antigravityEngine, grok: grokEngine, kimi: kimiEngine,
};
const TEST_ENGINES = new Map<EngineKind, Engine>();
const baseEngine = (provider: EngineKind) => TEST_ENGINES.get(provider) || BASE_ENGINES[provider];
export interface ChatLockTiming {
  readonly operation: 'create' | 'unlock' | 'materialize' | 'reseal';
  readonly phase: string;
  readonly durationMs: number;
  readonly targets?: number;
  readonly files?: number;
  readonly bytes?: number;
}
let timingObserver: ((timing: ChatLockTiming) => void) | null = null;

export function setChatLockTimingObserverForTest(observer: ((timing: ChatLockTiming) => void) | null): void {
  if (process.env.CORTEX_CHAT_LOCK_TEST_MODE !== '1') throw new Error('Chat lock timing observation is test-only.');
  timingObserver = observer;
}

function observeTiming(timing: ChatLockTiming): void {
  try { timingObserver?.(timing); } catch { /* Measurement must never affect lock semantics. */ }
}

async function timed<T>(operation: ChatLockTiming['operation'], phase: string, work: () => Promise<T> | T): Promise<T> {
  const started = performance.now();
  try { return await work(); }
  finally { observeTiming({ operation, phase, durationMs: performance.now() - started }); }
}

function timedSync<T>(operation: ChatLockTiming['operation'], phase: string, work: () => T): T {
  const started = performance.now();
  try { return work(); }
  finally { observeTiming({ operation, phase, durationMs: performance.now() - started }); }
}
const STABILIZATION: Record<EngineKind, { maxPasses: number; quietMs: number; deadlineMs: number }> = {
  claude: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
  codex: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  meta: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  local: { maxPasses: 4, quietMs: 750, deadlineMs: 45_000 },
  antigravity: { maxPasses: 3, quietMs: 1_000, deadlineMs: 45_000 },
  grok: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
  kimi: { maxPasses: 3, quietMs: 500, deadlineMs: 30_000 },
};

export function setChatLockTestEngine(provider: EngineKind, engine: Engine | null): void {
  if (process.env.CORTEX_CHAT_LOCK_TEST_MODE !== '1') throw new Error('Chat lock engine injection is test-only.');
  if (engine) TEST_ENGINES.set(provider, engine); else TEST_ENGINES.delete(provider);
}

export class ChatLockError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) {
    super(message); this.name = 'ChatLockError';
  }
}

interface Lease { dek: Buffer; manifest: ChatLockManifest; unlockedAt: number }
type LeaseStore = Map<string, Lease>;
declare global { var __cortexChatLockLeases: LeaseStore | undefined; }
const leases = globalThis.__cortexChatLockLeases ??= new Map();

function now(): string { return new Date().toISOString(); }
function providerHomeIdentity(provider: EngineKind): string {
  return `sch1_${crypto.createHash('sha256').update(`${provider}\0${sessionCatalogProviderHome(provider)}`, 'utf8').digest('base64url')}`;
}
function identityDigest(target: ChatLockTargetIdentity): string {
  return targetDigest(providerHomeIdentity(target.provider), target.provider, target.sessionId);
}
function generationDir(lockId: string, generationId: string): string {
  return path.join(chatLockPolicyDir(lockId), 'generations', generationId);
}
function manifestAad(lockId: string, generationId: string): string { return `manifest:${lockId}:${generationId}`; }
function artifactAad(lockId: string, generationId: string, artifactId: string): string { return `artifact:${lockId}:${generationId}:${artifactId}`; }

function cortexDerivativePaths(target: ChatLockTargetIdentity): string[] {
  const paths: string[] = [];
  const speechFile = voiceHistoryFile(target.provider, target.sessionId);
  if (fs.existsSync(speechFile)) paths.push(speechFile);
  const hash = crypto.createHash('sha1').update(`${target.provider}:${target.slug}:${target.sessionId}`).digest('hex').slice(0, 8);
  const tail = (target.slug.split('/').pop() || target.slug).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'conversation';
  const conversationVault = path.join(CONVERSATION_VAULTS_DIR, `${tail}-${hash}`);
  if (fs.existsSync(conversationVault)) paths.push(conversationVault);
  let entries: string[] = [];
  try { entries = fs.readdirSync(SESSION_FORKS_DIR).filter((name) => name.startsWith('fork_')); } catch {}
  for (const name of entries) {
    const directory = path.join(SESSION_FORKS_DIR, name);
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
      const source = manifest?.boundary?.source;
      if (source?.provider === target.provider && source?.slug === target.slug && source?.sessionId === target.sessionId) paths.push(directory);
    } catch { /* Ignore unrelated/incomplete fork state. */ }
  }
  return paths;
}

function publicStatus(policy: ChatLockPolicyRecord): ChatLockPublicStatus {
  const lease = leases.get(policy.id);
  return {
    id: policy.id, scope: policy.scope, provider: policy.provider, protectionLevel: policy.protectionLevel,
    state: policy.state, targetCount: policy.targetDigests.length, touchIdEnabled: policy.touchIdEnabled,
    autoLockMinutes: policy.autoLockMinutes, createdAt: policy.createdAt, updatedAt: policy.updatedAt,
    ...(lease ? { unlockedTargets: lease.manifest.targets.map((target: ChatLockManifestTarget) => ({ provider: target.provider, slug: target.slug, sessionId: target.sessionId, title: target.title })) } : {}),
    ...(policy.errorCode ? { errorCode: policy.errorCode } : {}),
  };
}

export function listChatLockStatus(): ChatLockPublicStatus[] {
  return listChatLockPolicies().map((policy) => {
    if (!leases.has(policy.id) && policy.state === 'unlocked') {
      const sealed = { ...policy, state: 'sealed' as const, updatedAt: now() };
      writeChatLockPolicy(sealed); return publicStatus(sealed);
    }
    if (!leases.has(policy.id) && (policy.state === 'materialized' || policy.state === 'pending_seal')) {
      const recovery = { ...policy, state: 'recovery_required' as const, updatedAt: now(), errorCode: 'chat_lock_recovery_required' };
      writeChatLockPolicy(recovery); return publicStatus(recovery);
    }
    return publicStatus(policy);
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function chatLockForTarget(target: ChatLockTargetIdentity): ChatLockPolicyRecord | null {
  return findChatLockPolicyByDigest(identityDigest(target));
}

export function chatLockKeyMaterial(lockId: string) {
  const policy = readChatLockPolicy(lockId);
  if (!policy?.generation) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  return { privateWrapper: policy.privateWrapper, wrappedDek: policy.generation.wrappedDek, touchIdEnabled: policy.touchIdEnabled };
}

function resolveTargets(input: ChatLockCreateInput): Array<ChatLockTargetIdentity & { title: string; mtime: number }> {
  const engine = baseEngine(input.provider);
  const project = engine.listProjects().find((item) => item.slug === input.slug);
  if (!project) throw new ChatLockError('chat_lock_source_missing', 404, 'The project is no longer available.');
  const sessions = input.scope === 'project'
    ? project.sessions
    : project.sessions.filter((session) => session.sessionId === input.sessionId);
  if (!sessions.length || sessions.length > MAX_TARGETS) throw new ChatLockError('chat_lock_source_missing', 404, 'The conversation is no longer available.');
  return sessions.map((session) => ({ provider: input.provider, slug: input.slug, sessionId: session.sessionId, title: session.contactName || session.title, mtime: session.mtime }));
}

async function ensureTargetsIdle(targets: readonly ChatLockTargetIdentity[]): Promise<void> {
  for (const target of targets) {
    if (hasActiveTurnForSession(target.provider, target.sessionId)) throw new ChatLockError('chat_lock_busy', 409, 'Wait for the active response to finish before locking.');
    const conversation = baseEngine(target.provider).readSession(target.slug, target.sessionId);
    if (conversation.activeTurn) throw new ChatLockError('chat_lock_busy', 409, 'This provider is still writing the conversation.');
    await baseEngine(target.provider).assertSessionLockable?.(target.slug, target.sessionId);
  }
}

function removePlaintext(manifest: ChatLockManifest): void {
  for (const target of manifest.targets) {
    for (const file of target.files) fs.rmSync(file.absolutePath, { force: true });
    for (const directory of [...target.directories].sort((a, b) => b.length - a.length)) {
      try { fs.rmdirSync(directory); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new ChatLockError('chat_lock_plaintext_cleanup_failed', 503, 'A provider artifact appeared while the conversation was being sealed.');
        }
      }
    }
  }
}

function bundleFingerprint(bundle: ResolvedChatLockBundle): string {
  const rows = bundle.files.map((file) => [file.absolutePath, file.size, file.mtimeMs]);
  return crypto.createHash('sha256').update(JSON.stringify([bundle.directories, rows])).digest('hex');
}

async function resolveStableBundle(target: ChatLockTargetIdentity): Promise<ResolvedChatLockBundle> {
  const bounds = STABILIZATION[target.provider];
  const quietMs = process.env.CORTEX_CHAT_LOCK_TEST_MODE === '1' ? Math.min(bounds.quietMs, 5) : bounds.quietMs;
  const startedAt = Date.now();
  let previous = '';
  for (let pass = 0; pass < bounds.maxPasses && Date.now() - startedAt <= bounds.deadlineMs; pass += 1) {
    const bundle = resolveChatLockBundle(baseEngine(target.provider), target.slug, target.sessionId, cortexDerivativePaths(target));
    const fingerprint = bundleFingerprint(bundle);
    if (fingerprint === previous) return bundle;
    previous = fingerprint;
    if (pass + 1 < bounds.maxPasses) await new Promise((resolve) => setTimeout(resolve, quietMs));
  }
  throw new ChatLockError('chat_lock_stabilization_timeout', 503, 'The provider files did not become stable before the safety deadline.');
}

async function sealTargets(input: {
  operation: 'create' | 'reseal';
  lockId: string;
  publicKeyPem: string;
  targets: readonly (ChatLockTargetIdentity & { title: string; mtime: number; voiceHistory?: readonly VoiceHistoryTurn[] })[];
}): Promise<{ generation: NonNullable<ChatLockPolicyRecord['generation']>; manifest: ChatLockManifest; dek: Buffer }> {
  const stableBundles = await timed(input.operation, 'resolve-stable-bundles', () => Promise.all(input.targets.map(async (target) => ({
    target,
    bundle: await resolveStableBundle(target),
    conversation: baseEngine(target.provider).readSession(target.slug, target.sessionId, { full: true }),
  }))));
  const generationId = crypto.randomBytes(16).toString('hex');
  const directory = generationDir(input.lockId, generationId);
  const artifactsDirectory = path.join(directory, 'artifacts');
  fs.mkdirSync(artifactsDirectory, { recursive: true, mode: 0o700 });
  const dek = randomDataKey();
  const seenPaths = new Set<string>(); let fileCount = 0; let totalBytes = 0;
  const manifestTargets: ChatLockManifestTarget[] = [];
  try {
    const encryptStarted = performance.now();
    for (const { target, bundle, conversation } of stableBundles) {
      const files = bundle.files.map((file, index) => {
        if (seenPaths.has(file.absolutePath)) throw new ChatLockError('chat_lock_overlap', 409, 'Two protected conversations share a provider artifact.');
        seenPaths.add(file.absolutePath); fileCount += 1; totalBytes += file.size;
        if (fileCount > MAX_FILES || totalBytes > MAX_TOTAL_BYTES) throw new ChatLockError('chat_lock_too_large', 413, 'This conversation is too large to lock safely.');
        const artifactId = `${file.id}-${index}`;
        const containerFile = path.join('artifacts', `${artifactId}.clcv`);
        encryptChatLockFile(file.absolutePath, path.join(directory, containerFile), dek, artifactAad(input.lockId, generationId, artifactId));
        const after = fs.lstatSync(file.absolutePath);
        if (!after.isFile() || after.isSymbolicLink() || after.size !== file.size || after.mtimeMs !== file.mtimeMs) {
          throw new ChatLockError('chat_lock_source_changed', 409, 'The provider changed this conversation while it was being locked.');
        }
        return { ...file, id: artifactId, containerFile };
      });
      const voiceHistory = mergeLockedVoiceHistory(target.voiceHistory || [], readVoiceHistoryFile(voiceHistoryFile(target.provider, target.sessionId)));
      manifestTargets.push({ ...target, directories: bundle.directories, files, conversation, voiceHistory });
    }
    observeTiming({ operation: input.operation, phase: 'encrypt-artifacts', durationMs: performance.now() - encryptStarted,
      targets: stableBundles.length, files: fileCount, bytes: totalBytes });
    const verifyStarted = performance.now();
    for (const { target, bundle } of stableBundles) {
      const current = resolveChatLockBundle(baseEngine(target.provider), target.slug, target.sessionId, cortexDerivativePaths(target));
      if (bundleFingerprint(current) !== bundleFingerprint(bundle)) {
        throw new ChatLockError('chat_lock_source_changed', 409, 'The provider created or changed a conversation artifact while it was being encrypted.');
      }
    }
    observeTiming({ operation: input.operation, phase: 'verify-stable-bundles', durationMs: performance.now() - verifyStarted,
      targets: stableBundles.length, files: fileCount, bytes: totalBytes });
    const manifest: ChatLockManifest = { schemaVersion: CHAT_LOCK_SCHEMA_VERSION, policyId: input.lockId, generationId, createdAt: now(), targets: manifestTargets };
    const manifestFile = 'manifest.clcv';
    timedSync(input.operation, 'encrypt-manifest', () => encryptChatLockJson(manifest, path.join(directory, manifestFile), dek, manifestAad(input.lockId, generationId)));
    return { generation: { id: generationId, wrappedDek: wrapDataKey(input.publicKeyPem, dek), manifestFile, createdAt: manifest.createdAt }, manifest, dek };
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true }); dek.fill(0); throw error;
  }
}

export async function createChatLock(input: ChatLockCreateInput): Promise<ChatLockPublicStatus> {
  if (!['session', 'project'].includes(input.scope) || !input.publicKeyPem.includes('PUBLIC KEY')) throw new ChatLockError('chat_lock_invalid', 400, 'The lock request is invalid.');
  const targets = timedSync('create', 'resolve-targets', () => resolveTargets(input));
  // A held CLI registers as an owner of its session and writes the transcript when it closes.
  await Promise.all(targets.filter((target) => target.provider === 'claude')
    .map((target) => releaseHeldClaudeSession(target.sessionId, 'chat_lock')));
  await timed('create', 'ensure-targets-idle', () => ensureTargetsIdle(targets));
  const digests = targets.map(identityDigest);
  if (digests.some((digest) => !!findChatLockPolicyByDigest(digest))) throw new ChatLockError('chat_lock_overlap', 409, 'This conversation already belongs to a lock policy.');
  const lockId = crypto.randomBytes(16).toString('hex');
  const sealed = await timed('create', 'seal-targets', () => sealTargets({ operation: 'create', lockId, publicKeyPem: input.publicKeyPem, targets }));
  const timestamp = now();
  let policy: ChatLockPolicyRecord = {
    schemaVersion: CHAT_LOCK_SCHEMA_VERSION, id: lockId, scope: input.scope, provider: input.provider,
    protectionLevel: 'canonical', state: 'sealed', targetDigests: digests, publicKeyPem: input.publicKeyPem,
    privateWrapper: input.privateWrapper, createdAt: timestamp, updatedAt: timestamp, generation: sealed.generation,
    touchIdEnabled: input.touchIdEnabled, autoLockMinutes: input.autoLockMinutes === 5 || input.autoLockMinutes === 30 || input.autoLockMinutes === 60 ? input.autoLockMinutes : 15,
  };
  writeChatLockPolicy(policy);
  for (const target of sealed.manifest.targets) forgetRealtimeContinuityForSession(target.provider, voiceHistoryHomeKey(target.provider), target.sessionId);
  try { timedSync('create', 'remove-plaintext', () => removePlaintext(sealed.manifest)); }
  catch {
    policy = { ...policy, state: 'recovery_required', updatedAt: now(), errorCode: 'chat_lock_plaintext_cleanup_failed' };
    writeChatLockPolicy(policy);
  } finally {
    clearSubagentServerCaches();
    sealed.dek.fill(0);
  }
  invalidateCodexThreadNames();
  if (process.env.CORTEX_CHAT_LOCK_TEST_MODE !== '1') {
    try {
      const memory = await import('@/lib/memory/store');
      await timed('create', 'remove-memory', () => memory.removeMemoryRecordsForSessions(targets.map((target) => ({ providerKind: target.provider, sessionId: target.sessionId }))));
    } catch (error) { console.warn('[chat-lock] Memory cleanup after sealing failed', error); }
  }
  // Remove the locked sessions' exact graph contributions. Older or edited
  // vaults without attributable ledgers fall back to a full privacy rebuild.
  // The runtime gate still filters immediately if either cleanup cannot complete.
  if (process.env.CORTEX_CHAT_LOCK_TEST_MODE !== '1') {
    try {
      const graph = await import('@/lib/knowledge-graph');
      const removed = await timed('create', 'prune-knowledge-graph', () => graph.removeSessionContributions(
        targets.map((target) => ({ providerKind: target.provider, slug: target.slug, sessionId: target.sessionId })),
      ));
      if (!removed.removed) await timed('create', 'rebuild-knowledge-graph', () => graph.rebuildGraph());
    }
    catch (error) { console.warn('[chat-lock] Knowledge Graph rebuild after sealing failed', error); }
  }
  return publicStatus(policy);
}

function readManifest(policy: ChatLockPolicyRecord, dek: Buffer): ChatLockManifest {
  if (!policy.generation) throw new ChatLockError('chat_lock_corrupt', 503, 'The encrypted chat has no generation.');
  const file = path.join(generationDir(policy.id, policy.generation.id), policy.generation.manifestFile);
  const manifest = decryptChatLockJson<ChatLockManifest>(file, dek, manifestAad(policy.id, policy.generation.id));
  if (manifest.policyId !== policy.id || manifest.generationId !== policy.generation.id || manifest.schemaVersion !== CHAT_LOCK_SCHEMA_VERSION) {
    throw new ChatLockError('chat_lock_corrupt', 503, 'The encrypted chat manifest is invalid.');
  }
  return manifest;
}

export async function unlockChatLock(lockId: string, dekBase64: string): Promise<ChatLockPublicStatus> {
  const policy = readChatLockPolicy(lockId);
  if (!policy) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  const dek = Buffer.from(dekBase64, 'base64');
  if (dek.length !== 32) throw new ChatLockError('chat_lock_key_invalid', 403, 'The unlock key is invalid.');
  const manifest = timedSync('unlock', 'decrypt-manifest', () => readManifest(policy, dek));
  leases.get(lockId)?.dek.fill(0);
  leases.set(lockId, { dek, manifest, unlockedAt: Date.now() });
  if (manifest.recoveryRaw) {
    const lease = leases.get(lockId)!;
    materialize(policy, lease);
    await reseal({ ...policy, state: 'materialized' }, lease);
    return publicStatus(readChatLockPolicy(lockId)!);
  }
  const hasPlaintext = manifest.targets.some((target) => target.files.some((file) => fs.existsSync(file.absolutePath)));
  const next = { ...policy, state: hasPlaintext ? 'materialized' as const : 'unlocked' as const, updatedAt: now(), errorCode: undefined };
  writeChatLockPolicy(next);
  return publicStatus(next);
}

export function chatLockRecoveryDescriptor(lockId: string) {
  const policy = readChatLockPolicy(lockId);
  if (!policy) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  const lease = leaseForPolicy(policy);
  return {
    schemaVersion: 1,
    lockId,
    policyFile: path.join(chatLockPolicyDir(lockId), 'public.json'),
    policyDir: chatLockPolicyDir(lockId),
    publicKeyPem: policy.publicKeyPem,
    targets: lease.manifest.targets.map((target: ChatLockManifestTarget) => ({
      provider: target.provider, slug: target.slug, sessionId: target.sessionId, title: target.title, mtime: target.mtime,
      directories: target.directories,
      files: target.files.map((file) => ({ absolutePath: file.absolutePath, mode: file.mode, mtimeMs: file.mtimeMs })),
    })),
  };
}

export async function recoverChatLock(lockId: string, descriptor: unknown): Promise<ChatLockPublicStatus> {
  const policy = readChatLockPolicy(lockId);
  if (!policy) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  const value = descriptor as { schemaVersion?: unknown; lockId?: unknown; targets?: unknown };
  if (value?.schemaVersion !== 1 || value.lockId !== lockId || !Array.isArray(value.targets) || value.targets.length < 1 || value.targets.length > MAX_TARGETS) {
    throw new ChatLockError('chat_lock_recovery_invalid', 400, 'The chat lock recovery descriptor is invalid.');
  }
  const targets = value.targets.map((row: any) => {
    if (!row || row.provider !== policy.provider || typeof row.slug !== 'string' || typeof row.sessionId !== 'string'
      || typeof row.title !== 'string' || !Number.isFinite(row.mtime)) throw new ChatLockError('chat_lock_recovery_invalid', 400, 'The chat lock recovery target is invalid.');
    return { provider: policy.provider, slug: row.slug, sessionId: row.sessionId, title: row.title, mtime: row.mtime };
  });
  if (targets.some((target) => !policy.targetDigests.includes(identityDigest(target)))) throw new ChatLockError('chat_lock_recovery_invalid', 400, 'The recovery target does not match this policy.');
  if (targets.every((target) => {
    try { return !baseEngine(target.provider).getSessionFilePath?.(target.slug, target.sessionId); } catch { return false; }
  })) {
    const sealedPolicy = { ...policy, state: 'sealed' as const, updatedAt: now(), errorCode: undefined };
    writeChatLockPolicy(sealedPolicy);
    clearSubagentServerCaches();
    return publicStatus(sealedPolicy);
  }
  let sealed: Awaited<ReturnType<typeof sealTargets>>;
  try { sealed = await sealTargets({ operation: 'reseal', lockId, publicKeyPem: policy.publicKeyPem, targets }); }
  catch (error) {
    if (error instanceof ChatLockError && error.code === 'chat_lock_stabilization_timeout') {
      writeChatLockPolicy({ ...policy, state: 'recovery_required', updatedAt: now(), errorCode: error.code });
    }
    clearSubagentServerCaches();
    throw error;
  }
  const previousGeneration = policy.generation;
  const next: ChatLockPolicyRecord = { ...policy, state: 'sealed', updatedAt: now(), generation: sealed.generation, errorCode: undefined };
  writeChatLockPolicy(next);
  try { removePlaintext(sealed.manifest); }
  catch (error) {
    writeChatLockPolicy({ ...next, state: 'recovery_required', updatedAt: now(), errorCode: 'chat_lock_plaintext_cleanup_failed' });
    sealed.dek.fill(0); throw error;
  } finally {
    clearSubagentServerCaches();
  }
  sealed.dek.fill(0);
  if (previousGeneration && previousGeneration.id !== sealed.generation.id) fs.rmSync(generationDir(lockId, previousGeneration.id), { recursive: true, force: true });
  return publicStatus(next);
}

function leaseForPolicy(policy: ChatLockPolicyRecord): Lease {
  const lease = leases.get(policy.id);
  if (!lease) throw new ChatLockError('chat_locked', 423, 'Unlock this conversation to continue.');
  return lease;
}

export function readChatLockConversation(target: ChatLockTargetIdentity) {
  const policy = chatLockForTarget(target);
  if (!policy) return null;
  const targetDigestValue = identityDigest(target);
  const row = leaseForPolicy(policy).manifest.targets.find((item) => identityDigest(item) === targetDigestValue);
  if (!row) throw new ChatLockError('chat_lock_corrupt', 503, 'The unlocked chat manifest does not contain this conversation.');
  if (!row.conversation) throw new ChatLockError('chat_lock_recovery_required', 503, 'Repair this encrypted conversation before reading it.');
  return row.conversation;
}

function mergeLockedVoiceHistory(left: readonly VoiceHistoryTurn[], right: readonly VoiceHistoryTurn[]): VoiceHistoryTurn[] {
  return [...new Map([...left, ...right].map(row => [row.id, row])).values()];
}

/** Protected voice text stays in the encrypted manifest even for read-only
 * unlocks. This never opens a plaintext provider window. */
export function readChatLockVoiceHistory(target: ChatLockTargetIdentity): VoiceHistoryTurn[] | null {
  const policy = chatLockForTarget(target);
  if (!policy) return null;
  const lease = leaseForPolicy(policy);
  const row = lease.manifest.targets.find(item => identityDigest(item) === identityDigest(target));
  if (!row) throw new ChatLockError('chat_lock_corrupt', 503, 'The protected voice history owner was not found.');
  return [...(row.voiceHistory || [])];
}

export function appendChatLockVoiceHistory(target: ChatLockTargetIdentity, entry: VoiceHistoryTurn, replace = false): boolean {
  const policy = chatLockForTarget(target);
  if (!policy) return false;
  if (!validVoiceHistoryTurn(entry) || !policy.generation) throw new ChatLockError('chat_lock_corrupt', 503, 'Invalid protected voice history.');
  const lease = leaseForPolicy(policy);
  const index = lease.manifest.targets.findIndex(item => identityDigest(item) === identityDigest(target));
  if (index < 0) throw new ChatLockError('chat_lock_corrupt', 503, 'The protected voice history owner was not found.');
  const row = lease.manifest.targets[index];
  if (row.voiceHistory?.some(value => value.id === entry.id && (!replace || value.text === entry.text))) return true;
  const voiceHistory = mergeLockedVoiceHistory(row.voiceHistory || [], [entry]);
  // During an existing provider write lease, include new speech in the private
  // derivative file too, so public-key crash recovery can preserve it.
  if (policy.state === 'materialized') replaceVoiceHistoryFile(voiceHistoryFile(target.provider, target.sessionId), voiceHistory);
  const targets = [...lease.manifest.targets]; targets[index] = { ...row, voiceHistory };
  const manifest = { ...lease.manifest, targets };
  const directory = generationDir(policy.id, policy.generation.id);
  const staged = path.join(directory, `voice-${crypto.randomUUID()}.clcv`);
  try {
    encryptChatLockJson(manifest, staged, lease.dek, manifestAad(policy.id, policy.generation.id));
    fs.renameSync(staged, path.join(directory, policy.generation.manifestFile));
    lease.manifest = manifest;
  } finally { fs.rmSync(staged, { force: true }); }
  return true;
}

function materialize(policy: ChatLockPolicyRecord, lease: Lease): void {
  if (!policy.generation) throw new ChatLockError('chat_lock_corrupt', 503, 'The encrypted chat has no generation.');
  const started = performance.now();
  for (const target of lease.manifest.targets) {
    for (const directory of target.directories) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const file of target.files) {
      if (fs.existsSync(file.absolutePath)) throw new ChatLockError('chat_lock_conflict', 409, 'The provider recreated a protected file while it was locked.');
      const temporary = `${file.absolutePath}.${crypto.randomUUID()}.chat-lock-tmp`;
      decryptChatLockFile(path.join(generationDir(policy.id, policy.generation.id), file.containerFile), temporary, lease.dek, artifactAad(policy.id, policy.generation.id, file.id));
      fs.chmodSync(temporary, file.mode); fs.renameSync(temporary, file.absolutePath);
      try { fs.utimesSync(file.absolutePath, new Date(), new Date(file.mtimeMs)); } catch {}
    }
  }
  observeTiming({ operation: 'materialize', phase: 'decrypt-artifacts', durationMs: performance.now() - started,
    targets: lease.manifest.targets.length,
    files: lease.manifest.targets.reduce((count, target) => count + target.files.length, 0),
    bytes: lease.manifest.targets.reduce((total, target) => total + target.files.reduce((sum, file) => sum + file.size, 0), 0) });
  // Bring metadata-only speech into this existing plaintext write window too.
  // The crash guardian can then preserve every completed voice turn using only
  // the public sealing key, even if the host dies during provider execution.
  for (const target of lease.manifest.targets) {
    if (target.voiceHistory?.length) replaceVoiceHistoryFile(voiceHistoryFile(target.provider, target.sessionId), target.voiceHistory);
  }
  writeChatLockPolicy({ ...policy, state: 'materialized', updatedAt: now() });
}

async function reseal(policy: ChatLockPolicyRecord, lease: Lease): Promise<void> {
  const targets = lease.manifest.targets.map(({ provider, slug, sessionId, title, mtime, voiceHistory }) => ({ provider, slug, sessionId, title, mtime, voiceHistory }));
  const sealed = await sealTargets({ operation: 'reseal', lockId: policy.id, publicKeyPem: policy.publicKeyPem, targets });
  const previous = policy.generation;
  const keepUnlocked = leases.get(policy.id) === lease && policy.state !== 'pending_seal';
  const next: ChatLockPolicyRecord = { ...policy, state: keepUnlocked ? 'unlocked' : 'sealed', updatedAt: now(), generation: sealed.generation, errorCode: undefined };
  writeChatLockPolicy(next);
  try { removePlaintext(sealed.manifest); }
  catch (error) {
    writeChatLockPolicy({ ...next, state: 'recovery_required', updatedAt: now(), errorCode: 'chat_lock_plaintext_cleanup_failed' });
    sealed.dek.fill(0); throw error;
  } finally {
    clearSubagentServerCaches();
  }
  lease.dek.fill(0); lease.dek = sealed.dek; lease.manifest = sealed.manifest;
  if (!keepUnlocked) { sealed.dek.fill(0); leases.delete(policy.id); }
  if (previous && previous.id !== sealed.generation.id) fs.rmSync(generationDir(policy.id, previous.id), { recursive: true, force: true });
}

export async function withMaterializedChatLock<T>(target: ChatLockTargetIdentity, work: () => Promise<T>): Promise<T> {
  const policy = chatLockForTarget(target);
  if (!policy) return work();
  const lease = leaseForPolicy(policy);
  materialize(policy, lease);
  try { return await work(); }
  finally {
    const current = readChatLockPolicy(policy.id) || policy;
    try { await reseal(current, lease); }
    catch (error) {
      writeChatLockPolicy({ ...current, state: 'recovery_required', updatedAt: now(), errorCode: 'chat_lock_reseal_failed' });
      throw error;
    }
  }
}

export async function lockChatNow(lockId: string): Promise<ChatLockPublicStatus> {
  const policy = readChatLockPolicy(lockId);
  if (!policy) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  const lease = leases.get(lockId);
  for (const target of lease?.manifest.targets || []) forgetRealtimeContinuityForSession(target.provider, voiceHistoryHomeKey(target.provider), target.sessionId);
  if (policy.state === 'materialized' && lease) {
    const active = lease.manifest.targets.some((target: ChatLockManifestTarget) => hasActiveTurnForSession(target.provider, target.sessionId));
    if (active) {
      const pending = { ...policy, state: 'pending_seal' as const, updatedAt: now() };
      writeChatLockPolicy(pending); leases.delete(lockId);
      clearSubagentServerCaches();
      return publicStatus(pending);
    }
    await reseal(policy, lease);
  }
  leases.get(lockId)?.dek.fill(0); leases.delete(lockId);
  const current = readChatLockPolicy(lockId) || policy;
  const next = { ...current, state: 'sealed' as const, updatedAt: now() };
  writeChatLockPolicy(next);
  clearSubagentServerCaches();
  return publicStatus(next);
}

export async function lockAllChatsNow(): Promise<ChatLockPublicStatus[]> {
  const statuses: ChatLockPublicStatus[] = [];
  for (const policy of listChatLockPolicies()) statuses.push(await lockChatNow(policy.id));
  return statuses;
}

export function removeChatLock(lockId: string): void {
  const policy = readChatLockPolicy(lockId);
  if (!policy) throw new ChatLockError('chat_lock_not_found', 404, 'The encrypted chat was not found.');
  const lease = leaseForPolicy(policy);
  if (policy.state !== 'materialized') materialize(policy, lease);
  for (const target of lease.manifest.targets) {
    if (target.voiceHistory?.length) replaceVoiceHistoryFile(voiceHistoryFile(target.provider, target.sessionId), target.voiceHistory);
  }
  lease.dek.fill(0); leases.delete(lockId);
  fs.rmSync(chatLockPolicyDir(lockId), { recursive: true, force: true });
  invalidateChatLockPolicyCache();
  invalidateCodexThreadNames();
  clearSubagentServerCaches();
}

export function deleteEncryptedChatLock(lockId: string): void {
  const policy = readChatLockPolicy(lockId);
  if (policy && (policy.state === 'materialized' || policy.state === 'pending_seal')) {
    throw new ChatLockError('chat_lock_busy', 409, 'Wait for the protected provider turn to finish before deleting the encrypted chat.');
  }
  leases.get(lockId)?.dek.fill(0); leases.delete(lockId);
  fs.rmSync(chatLockPolicyDir(lockId), { recursive: true, force: true });
  invalidateChatLockPolicyCache();
  invalidateCodexThreadNames();
  clearSubagentServerCaches();
}
