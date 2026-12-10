import { createHash, randomUUID } from 'node:crypto';
import { projectDesktopSnapshot } from '../../electron/claude-desktop-bridge-policy';
import { resolveClaudeDesktopSession, type ClaudeDesktopSession } from './claude-desktop-metadata';
import { callClaudeDesktopHost, DesktopControlError } from './claude-desktop-host';
import type { DesktopAction, DesktopNativeSnapshot, DesktopRuntime } from './types';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { desktopPermissionRegistry } from './desktop-permission-registry';

interface Connection {
  expires: number;
  receipt?: { id: string; expires: number; generation: string; signature: string; consumed: boolean };
  pending?: { signature: string; action: DesktopAction };
  busy: boolean;
}
type NativeCall = (id: string, action?: DesktopAction, signature?: string) => Promise<DesktopNativeSnapshot>;
export function createClaudeDesktopRuntime(options: {
  resolve?: (slug: string, id: string) => ClaudeDesktopSession | null;
  call?: NativeCall; now?: () => number;
  isOwned?: (id: string) => boolean;
  registry?: ReturnType<typeof desktopPermissionRegistry>;
} = {}) {
  const registry = options.registry ?? desktopPermissionRegistry();
  const connections = new Map<string, Connection>();
  const resolve = options.resolve ?? resolveClaudeDesktopSession;
  const call = options.call ?? callClaudeDesktopHost;
  const now = options.now ?? Date.now;
  const isOwned = options.isOwned ?? ((id: string) => hasActiveTurnForSession('claude', id));
  const keyFor = (slug: string, id: string) => `${slug}\0${id}`;
  const prune = () => { for (const [key, connection] of connections) if (connection.expires < now() && !connection.busy) connections.delete(key); };
  const mapping = (slug: string, id: string) => {
    const identity = resolve(slug, id);
    if (!identity) throw new DesktopControlError('desktop_session_unavailable', 404);
    return identity;
  };
  function project(native: DesktopNativeSnapshot, identity: ClaudeDesktopSession, connection: Connection): DesktopRuntime {
    const projected = projectDesktopSnapshot(native, identity.desktopSessionId) as Pick<DesktopRuntime, 'status' | 'phase' | 'canStop'> & {
      permission: Omit<NonNullable<DesktopRuntime['permission']>, 'requestId'> | null;
    };
    projected.canStop = projected.canStop && native.capabilities?.canStop === true;
    // Answers go through the PermissionRequest hook; the native dialog is read-only.
    if (projected.permission) projected.permission.decisions = [];
    if (connection.pending && (native.signature !== connection.pending.signature || native.status !== 'available')) connection.pending = undefined;
    const usable = native.status === 'available' && !!native.signature && !connection.pending && !connection.busy
      && projected.canStop;
    if (usable && (!connection.receipt || connection.receipt.generation !== identity.generation
      || connection.receipt.signature !== native.signature || connection.receipt.expires < now())) {
      connection.receipt = { id: randomUUID(), expires: now() + 15000, generation: identity.generation, signature: native.signature!, consumed: false };
    }
    const receipt = usable && !connection.receipt?.consumed ? connection.receipt : undefined;
    const phase = connection.pending?.action === 'stop' ? 'stopping' : projected.phase;
    const view = { owner: 'claude-desktop' as const, connected: true, status: projected.status, phase,
      canStop: !!receipt && projected.canStop,
      permission: projected.permission ? { ...projected.permission, decisions: [], requestId: '', source: 'native' as const } : null,
      controlId: receipt?.id ?? null };
    return withRevision(view);
  }
  function withRevision(view: Omit<DesktopRuntime, 'revision'>): DesktopRuntime {
    return { ...view, revision: createHash('sha256').update(JSON.stringify(view)).digest('hex') };
  }
  /** A pending hook request is the answerable permission; it wins over Desktop's read-only dialog. */
  function withHookPermission(result: { available: boolean; runtime: DesktopRuntime | null }, sessionId: string) {
    const hook = registry.pendingFor(sessionId);
    if (!hook) return result;
    const { revision: _revision, ...base } = result.runtime ?? { owner: 'claude-desktop' as const, connected: false,
      status: 'available', phase: 'waiting_approval' as const, canStop: false, permission: null, controlId: null, revision: '' };
    return { available: true, runtime: withRevision({ ...base, phase: 'waiting_approval',
      permission: { title: hook.title, body: hook.reason ?? '', decisions: hook.decisions, requestId: hook.id,
        source: 'hook', kind: hook.kind, toolName: hook.toolName, target: hook.target, command: hook.command, reason: hook.reason } }) };
  }
  async function readNative(slug: string, id: string): Promise<{ available: boolean; runtime: DesktopRuntime | null }> {
    prune();
    const identity = resolve(slug, id);
    if (!identity) return { available: false, runtime: null };
    const connection = connections.get(keyFor(slug, id));
    if (!connection) return { available: true, runtime: null };
    connection.expires = now() + 300000;
    const native: DesktopNativeSnapshot = await call(identity.desktopSessionId).catch(error => ({ status: error instanceof DesktopControlError ? error.code : 'host_unavailable' }));
    if (native.status === 'available' && native.sessionId === identity.desktopSessionId) {
      registry.observeNativeIdle(id, !!native.permission || native.phase === 'waiting_approval');
    }
    return { available: true, runtime: project(native, identity, connection) };
  }
  async function read(slug: string, id: string) {
    return withHookPermission(await readNative(slug, id), id);
  }
  async function connect(slug: string, id: string) {
    prune(); mapping(slug, id);
    const key = keyFor(slug, id);
    if (!connections.has(key)) {
      if (connections.size >= 32) throw new DesktopControlError('connection_limit');
      connections.set(key, { expires: now() + 300000, busy: false });
    }
    return read(slug, id);
  }
  function disconnect(slug: string, id: string) {
    const connection = connections.get(keyFor(slug, id));
    if (connection?.busy) throw new DesktopControlError('control_busy');
    connections.delete(keyFor(slug, id));
    return { available: !!resolve(slug, id), runtime: null };
  }
  async function isActive(slug: string, id: string): Promise<boolean> {
    if (registry.pendingFor(id)) return true;
    const identity = resolve(slug, id);
    if (!identity) return false;
    const snapshot = await call(identity.desktopSessionId).catch(() => null);
    return !!registry.pendingFor(id) || snapshot?.status === 'available' && snapshot.sessionId === identity.desktopSessionId
      && (snapshot.phase === 'running' || snapshot.phase === 'waiting_approval');
  }
  async function act(slug: string, id: string, action: DesktopAction, controlId: string) {
    if (isOwned(id)) throw new DesktopControlError('cortex_turn_active');
    if (action !== 'stop') {
      const outcome = registry.decide(id, controlId, action);
      if (outcome !== 'delivered') throw new DesktopControlError(outcome === 'unavailable' ? 'action_unavailable' : 'stale_request');
      return { confirmed: true, ...(await read(slug, id)) };
    }
    prune();
    const connection = connections.get(keyFor(slug, id));
    const identity = mapping(slug, id);
    if (isOwned(id)) throw new DesktopControlError('cortex_turn_active');
    const receipt = connection?.receipt;
    if (!connection || !receipt || receipt.consumed || receipt.id !== controlId || receipt.expires < now()
      || receipt.generation !== identity.generation) throw new DesktopControlError('stale_request');
    if (connection.busy) throw new DesktopControlError('control_busy');
    connection.busy = true; receipt.consumed = true;
    try {
      const current = await call(identity.desktopSessionId);
      if (isOwned(id)) throw new DesktopControlError('cortex_turn_active');
      if (current.signature !== receipt.signature || resolve(slug, id)?.generation !== receipt.generation) throw new DesktopControlError('stale_request');
      const capability = projectDesktopSnapshot(current, identity.desktopSessionId);
      if (!(capability.canStop && current.capabilities?.canStop)) throw new DesktopControlError('action_unavailable');
      connection.pending = { signature: receipt.signature, action };
      const result = await call(identity.desktopSessionId, action, receipt.signature);
      if (result.status !== 'action_requested') throw new DesktopControlError(result.status);
      const after = await call(identity.desktopSessionId);
      const confirmed = after.status === 'available' && after.phase === 'idle' && !after.canStop && !after.permission;
      if (confirmed) connection.pending = undefined;
      connection.busy = false;
      return { confirmed, available: true, runtime: project(after, identity, connection) };
    } catch (error) {
      // A definite rejection permits a new manual attempt after fresh readback.
      // An unknown transport outcome stays pending and is never auto-retried.
      if (error instanceof DesktopControlError && error.status < 500) {
        connection.pending = undefined; connection.receipt = undefined;
      }
      throw error;
    } finally { connection.busy = false; }
  }
  return { read, connect, disconnect, isActive, act, session: (slug: string, id: string) => resolve(slug, id) };
}
declare global { var __cortexClaudeDesktopRuntime: ReturnType<typeof createClaudeDesktopRuntime> | undefined; }
export function claudeDesktopRuntime() {
  if (!globalThis.__cortexClaudeDesktopRuntime || typeof globalThis.__cortexClaudeDesktopRuntime.session !== 'function') {
    globalThis.__cortexClaudeDesktopRuntime = createClaudeDesktopRuntime();
  }
  return globalThis.__cortexClaudeDesktopRuntime;
}
