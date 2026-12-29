import { installedAppMcpSpecs } from '@/lib/appstore/engine/mcp';
import { installedCallbotApp } from '@/lib/callbot-config';
import type { EngineKind } from '@/lib/engines/types';
import { listMcpServers } from '@/lib/mcp';

const CACHE_MS = 10 * 60_000;
// `mcp list` health-checks every server; a call must not wait that long.
const WAIT_MS = 2_500;
const listed = new Map<EngineKind, { at: number; names: Promise<string[]> }>();

function configured(kind: EngineKind): Promise<string[]> {
  const cached = listed.get(kind);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.names;
  const names = listMcpServers(kind)
    .then((servers) => servers.filter((server) => server.status !== 'needs_auth').map((server) => server.name))
    .catch(() => []);
  listed.set(kind, { at: Date.now(), names });
  return names;
}

/** The MCP servers Cortex itself adds to a chat, which `mcp list` does not show. */
function builtIn(kind: EngineKind): string[] {
  try {
    const apps = installedAppMcpSpecs({ provider: kind, chromeDevToolsTarget: 'cortex' }).map((spec) => spec.name);
    return installedCallbotApp() ? ['CallBot', ...apps] : apps;
  } catch {
    return [];
  }
}

/** Names only, so the voice model can recognise one that was misheard. */
export async function chatToolServerNames(kind: EngineKind): Promise<string[]> {
  const own = builtIn(kind);
  const others = await Promise.race([
    configured(kind),
    new Promise<string[]>((resolve) => setTimeout(() => resolve([]), WAIT_MS)),
  ]);
  const names = [...own, ...others]
    .map((name) => name.replace(/^claude\.ai /, '').replace(/^plugin:[^:]+:/, '').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 40))
    .filter(Boolean);
  return [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].slice(0, 40);
}
