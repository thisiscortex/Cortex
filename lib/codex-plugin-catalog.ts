import { spawn } from 'child_process';
import readline from 'readline';

/**
 * One-shot read of Codex's plugin catalog through `codex app-server`
 * (`plugin/list`). Unlike `codex plugin list --json`, it carries each plugin's
 * display name, descriptions, remote logo, category and the featured ordering;
 * the CLI output only has opaque ids (`app-6a83…`) for remote plugins.
 */
export interface CodexCatalogPlugin {
  id: string;
  marketplace: string;
  name: string;
  version?: string;
  installed: boolean;
  enabled: boolean;
  installPolicy?: string;
  authPolicy?: string;
  sourcePath?: string;
  displayName?: string;
  shortDescription?: string;
  longDescription?: string;
  developerName?: string;
  category?: string;
  logoUrl?: string;
  /** Position in the server's featured list; undefined when not featured. */
  featuredRank?: number;
}

const CATALOG_TIMEOUT_MS = 8_000;

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

export function parseCodexPluginList(result: any): CodexCatalogPlugin[] {
  const featured: string[] = Array.isArray(result?.featuredPluginIds) ? result.featuredPluginIds : [];
  const out: CodexCatalogPlugin[] = [];
  for (const marketplace of Array.isArray(result?.marketplaces) ? result.marketplaces : []) {
    const marketplaceName = str(marketplace?.name) || '';
    for (const plugin of Array.isArray(marketplace?.plugins) ? marketplace.plugins : []) {
      const id = str(plugin?.id);
      if (!id) continue;
      const ui = plugin.interface || {};
      const rank = featured.indexOf(id);
      out.push({
        id,
        marketplace: marketplaceName,
        name: str(plugin.name) || id.split('@')[0],
        version: str(plugin.version) || str(plugin.localVersion),
        installed: plugin.installed === true,
        enabled: plugin.enabled === true,
        installPolicy: str(plugin.installPolicy),
        authPolicy: str(plugin.authPolicy),
        sourcePath: str(plugin.source?.path),
        displayName: str(ui.displayName),
        shortDescription: str(ui.shortDescription),
        longDescription: str(ui.longDescription),
        developerName: str(ui.developerName),
        category: str(ui.category),
        logoUrl: str(ui.logoUrl) || str(ui.composerIconUrl),
        featuredRank: rank >= 0 ? rank : undefined,
      });
    }
  }
  return out;
}

export function fetchCodexPluginCatalog(binPath: string, env: NodeJS.ProcessEnv): Promise<CodexCatalogPlugin[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      child.kill();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('Codex plugin catalog timed out'))), CATALOG_TIMEOUT_MS);
    const send = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify(message)}\n`);
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let message: any;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.id === 1) {
        if (message.error) {
          finish(() => reject(new Error('Could not initialize the Codex plugin catalog')));
          return;
        }
        send({ method: 'initialized' });
        send({ id: 2, method: 'plugin/list', params: {} });
      } else if (message?.id === 2) {
        if (message.error) finish(() => reject(new Error(String(message.error?.message || 'plugin/list failed'))));
        else if (!Array.isArray(message.result?.marketplaces)) finish(() => reject(new Error('Invalid Codex plugin catalog response')));
        else finish(() => resolve(parseCodexPluginList(message.result)));
      }
    });
    child.on('error', (err) => finish(() => reject(err)));
    child.stdin.on('error', (err) => finish(() => reject(err)));
    child.on('close', () => finish(() => reject(new Error('codex app-server exited before replying'))));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'cortex-plugin-catalog', version: '1' } } });
  });
}
