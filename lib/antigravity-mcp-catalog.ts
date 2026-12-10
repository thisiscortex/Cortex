import { execFileSync } from 'child_process';
import https from 'https';
import os from 'os';
import path from 'path';
import { listAntigravityMcpServers } from './antigravity-mcp-manager';

export type AntigravityMcpCatalogEntry = {
  id: string; title: string; description: string; link?: string; installed: boolean;
};

export class AntigravityCatalogError extends Error {
  constructor(public readonly code: 'desktop_unavailable' | 'catalog_unavailable') {
    super(code === 'desktop_unavailable' ? 'Open Antigravity Desktop to browse its MCP Store.' : 'Could not load the Antigravity MCP Store.');
  }
}

// Only the installed Desktop process may supply the loopback port and CSRF
// token. Neither is accepted from the renderer, returned, cached or logged.
export function discoverAntigravityDesktop(): { ports: number[]; csrf: string } {
  if (process.platform !== 'darwin') throw new AntigravityCatalogError('desktop_unavailable');
  try {
    const binaries = ['/Applications/Antigravity.app', path.join(os.homedir(), 'Applications/Antigravity.app')]
      .map((app) => `${app}/Contents/Resources/bin/language_server`);
    const processes = execFileSync('/bin/ps', ['-U', String(process.getuid?.()), '-o', 'pid=,command='], { encoding: 'utf8', timeout: 3000, maxBuffer: 8 * 1024 * 1024 });
    for (const line of processes.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+(.*)$/);
      if (!match || !binaries.some((binary) => match[2].startsWith(`${binary} `))) continue;
      const csrf = match[2].match(/(?:^|\s)--csrf_token(?:=|\s+)([A-Za-z0-9_-]{16,256})(?:\s|$)/)?.[1];
      if (!csrf || !/(?:^|\s)--standalone(?:\s|$)/.test(match[2])) continue;
      const sockets = execFileSync('/usr/sbin/lsof', ['-nP', '-a', '-p', match[1], '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8', timeout: 3000, maxBuffer: 65536 });
      const ports = [...new Set([...sockets.matchAll(/127\.0\.0\.1:(\d+)\s+\(LISTEN\)/g)].map((socket) => Number(socket[1])))];
      if (ports.length && ports.length <= 4) return { ports, csrf };
    }
  } catch { /* Keep process arguments and diagnostics private. */ }
  throw new AntigravityCatalogError('desktop_unavailable');
}

export function readAntigravityDesktopCatalog(port: number, csrf: string, query: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ os: process.platform, searchQuery: query });
    const request = https.request({
      hostname: '127.0.0.1', port, method: 'POST',
      path: '/exa.language_server_pb.LanguageServerService/GetAvailableCascadePlugins',
      // Desktop generates its own TLS certificate; this exception is confined
      // to a fixed loopback address and a socket owned by its current process.
      rejectUnauthorized: false, agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-Codeium-Csrf-Token': csrf },
    }, (response) => {
      if (response.statusCode !== 200) { response.resume(); reject(new AntigravityCatalogError('catalog_unavailable')); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) { request.destroy(); reject(new AntigravityCatalogError('catalog_unavailable')); } else chunks.push(chunk);
      });
      response.on('error', () => reject(new AntigravityCatalogError('catalog_unavailable')));
      response.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new AntigravityCatalogError('catalog_unavailable')); } });
    });
    const deadline = setTimeout(() => { request.destroy(); reject(new AntigravityCatalogError('catalog_unavailable')); }, 8000);
    request.on('close', () => clearTimeout(deadline));
    request.setTimeout(5000, () => request.destroy());
    request.on('error', () => reject(new AntigravityCatalogError('catalog_unavailable')));
    request.end(body);
  });
}

export function projectAntigravityCatalog(value: unknown, installedNames: Set<string>): AntigravityMcpCatalogEntry[] {
  const plugins = (value as { plugins?: unknown })?.plugins;
  if (!Array.isArray(plugins) || plugins.length > 1000) throw new AntigravityCatalogError('catalog_unavailable');
  const entries: AntigravityMcpCatalogEntry[] = [];
  const ids = new Set<string>();
  for (const plugin of plugins) {
    if (!plugin || typeof plugin.id !== 'string' || !/^[A-Za-z0-9_.-]{1,200}$/.test(plugin.id) || ids.has(plugin.id) || typeof plugin.title !== 'string') continue;
    ids.add(plugin.id);
    let link: string | undefined;
    try {
      const url = new URL(plugin.link);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) link = url.toString();
    } catch { /* Unsupported or internal links are not shown. */ }
    entries.push({ id: plugin.id, title: plugin.title.slice(0, 300), description: typeof plugin.description === 'string' ? plugin.description.slice(0, 4000) : '', link, installed: installedNames.has(plugin.id) });
  }
  return entries;
}

export async function listAntigravityMcpCatalog(query: string): Promise<AntigravityMcpCatalogEntry[]> {
  const desktop = discoverAntigravityDesktop();
  let catalog: unknown;
  for (const port of desktop.ports) {
    try { catalog = await readAntigravityDesktopCatalog(port, desktop.csrf, query); break; } catch { /* Try the other Desktop listener (HTTP vs HTTPS). */ }
  }
  const installed = new Set(listAntigravityMcpServers().map((server) => server.name));
  return projectAntigravityCatalog(catalog, installed);
}
