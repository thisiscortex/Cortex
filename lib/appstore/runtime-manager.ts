import type { CortexAppManifest, ManagedService } from './manifest';
import { startHostBridge, type HostBridge } from './host-bridge/server';
import { clearAppEventQueue } from './host-bridge/events';
import { stackEnvironment } from './engine/environment';
import { hostTokenFingerprint, serviceHostTokenFingerprint, serviceRunning, startService, stopService } from './engine/process-supervisor';
import { waitForHealth } from './engine/supervisor';
import { readAppInstallState } from './state';
import { appBrowserHandlers, releaseAppBackgroundPages } from './host-bridge/browser';
import { appSiteBridgeHandlers } from './host-bridge/site-bridge';
import { reportAppServiceFailure } from './app-reporting';
import { hostEndpointFor } from './host-bridge/auth';
import { appPaths } from './paths';
import fs from 'fs';

// One bridge per app for the whole process. Route handlers and the engine are
// separate Next bundles; a module-local map let a session's MCP start mint a
// second grant, which revoked the token a running managed service already held.
// The in-flight promise is kept too, so concurrent callers share one start.
const BRIDGES_KEY = Symbol.for('cortex.appstore.hostBridges');
const bridges: Map<string, Promise<HostBridge>> = ((globalThis as Record<symbol, unknown>)[BRIDGES_KEY] ??=
  new Map<string, Promise<HostBridge>>()) as Map<string, Promise<HostBridge>>;

export async function ensureAppHostBridge(manifest: CortexAppManifest): Promise<HostBridge> {
  const current = bridges.get(manifest.id);
  if (current) return current;
  const starting = startHostBridge({
    appId: manifest.id,
    permissions: manifest.permissions,
    models: manifest.models,
    handlers: { ...appBrowserHandlers(), ...appSiteBridgeHandlers(manifest.id, manifest.surfaces.siteBridge) },
  });
  bridges.set(manifest.id, starting);
  starting.catch(() => { if (bridges.get(manifest.id) === starting) bridges.delete(manifest.id); });
  return starting;
}

export function hasAppHostBridge(appId: string): boolean {
  return bridges.has(appId);
}

export async function closeAppHostBridge(appId: string, options: { clearEvents?: boolean } = {}): Promise<void> {
  const pending = bridges.get(appId);
  bridges.delete(appId);
  await releaseAppBackgroundPages(appId);
  const bridge = pending ? await pending.catch(() => null) : null;
  if (bridge) await bridge.close();
  // A deep data dir moves the socket to a short temp path that app-root removal
  // would not touch, so uninstall clears it here.
  if (options.clearEvents && process.platform !== 'win32') {
    try {
      const endpoint = hostEndpointFor(appId);
      if (endpoint !== appPaths(appId).hostSocket) fs.unlinkSync(endpoint);
    } catch { /* already gone, or no short socket needed */ }
  }
  if (options.clearEvents) clearAppEventQueue(appId);
}

export async function managedServiceEnvironment(
  manifest: CortexAppManifest,
  ports: Record<string, number>,
): Promise<Record<string, string>> {
  const environment = stackEnvironment(manifest, ports);
  if (manifest.permissions.length === 0) return environment;
  const bridge = await ensureAppHostBridge(manifest);
  return { ...environment, ...bridge.env };
}

/**
 * Ensure a supervised service belongs to this host generation. A detached
 * process left by a previous Cortex process has an unusable in-memory token,
 * so it is restarted once before health is accepted.
 */
export async function ensureManagedService(
  manifest: CortexAppManifest,
  service: ManagedService,
): Promise<{ port: number; pid: number | null }> {
  const state = readAppInstallState(manifest.id);
  const port = state.ports[service.id];
  if (state.status !== 'installed' || port === undefined) {
    throw Object.assign(new Error(`No installed runtime was recorded for "${service.id}".`), { code: 'service_not_installed' });
  }
  if (service.start && serviceRunning(manifest.id, service.id)) {
    // A service holding a token from another grant (a previous Cortex process,
    // or a bridge that was rebuilt) can no longer reach the host: restart it.
    // Compared by fingerprint, so it holds no matter which bundle or process
    // started the service or created the bridge.
    const stale = manifest.permissions.length
      ? serviceHostTokenFingerprint(manifest.id, service.id) !== hostTokenFingerprint((await ensureAppHostBridge(manifest)).grant.token)
      : true;
    if (stale) await stopService(manifest.id, service.id);
  }
  const env = await managedServiceEnvironment(manifest, state.ports);
  if (service.start && !serviceRunning(manifest.id, service.id)) {
    startService(manifest.id, service, port, env);
  }
  try {
    await waitForHealth([service], state.ports);
  } catch (error) {
    // Host-observed: the app's service never answered its declared health path.
    if ((error as { code?: unknown })?.code === 'health_timeout') {
      reportAppServiceFailure(manifest.id, service.id, { operation: 'health_failed', category: 'operational' });
    }
    throw error;
  }
  return { port, pid: service.start ? startService(manifest.id, service, port, env) : null };
}

export async function stopManagedServices(manifest: CortexAppManifest): Promise<void> {
  for (const service of manifest.run.managed?.services ?? []) {
    if (service.start) await stopService(manifest.id, service.id);
  }
  await closeAppHostBridge(manifest.id);
}
