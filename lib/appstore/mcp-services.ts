import fs from 'node:fs';
import { APPS_ROOT } from './paths';
import { enginePackageFor } from './package-source';
import { readAppInstallState } from './state';
import { ensureAppHostBridge, ensureManagedService } from './runtime-manager';

const starting = new Map<string, Promise<void>>();
/** Start services required by provider-backed app MCPs before a provider spawns.
 * A broken optional app remains isolated; its own MCP reports its unavailable
 * service. The user can still use the rest of the Cortex conversation.
 */
export async function prepareInstalledAppMcpServices(enabledAppIds: readonly string[] = []): Promise<void> {
  const enabled = new Set(enabledAppIds);
  let ids: string[];
  try { ids = fs.readdirSync(APPS_ROOT, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); }
  catch { return; }
  await Promise.all(ids.map(async id => {
    try {
      if (readAppInstallState(id).status !== 'installed') return;
      const resolved = enginePackageFor(id);
      if (!resolved.handled || !('app' in resolved)) return;
      const manifest = resolved.app.manifest;
      if (!manifest.surfaces.mcp.length) return;
      let flight = starting.get(id);
      if (!flight) {
        flight = (async () => {
          if (manifest.permissions.length) await ensureAppHostBridge(manifest);
          if (manifest.permissions.includes('llm:invoke') || enabled.has(id)) {
            const services = manifest.run.managed?.services.filter(s => s.start
              && (s.activation !== 'on-demand' || enabled.has(id))) ?? [];
            for (const service of services) await ensureManagedService(manifest, service);
          }
        })()
          .finally(() => starting.delete(id));
        starting.set(id, flight);
      }
      await flight;
    } catch {
      console.warn('[App Store] A provider-backed app MCP service is unavailable:', /^[a-z0-9-]+$/.test(id) ? id : '(invalid app)');
    }
  }));
}
