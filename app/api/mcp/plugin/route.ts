import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { loadSettings } from '@/lib/settings';
import { listMcpServers, listPlugins, managePlugin, type PluginManageAction } from '@/lib/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS: PluginManageAction[] = ['install', 'enable', 'disable', 'uninstall'];

function resolveProvider(req: Request) {
  const settings = loadSettings();
  return normalizeEngineKind(new URL(req.url).searchParams.get('provider')) || settings.defaultProvider;
}

export async function GET(req: Request) {
  const provider = resolveProvider(req);
  const refresh = new URL(req.url).searchParams.get('refresh') === '1';
  try {
    return NextResponse.json({ provider, plugins: await listPlugins(provider, { refresh, strict: true }) });
  } catch {
    return NextResponse.json({ error: 'Could not load plugins from the provider. Retry to refresh the catalog.' }, { status: 503 });
  }
}

// Installs/removes Codex plugins, or enables/disables/uninstalls Claude plugins,
// then returns refreshed plugin and MCP server lists.
export async function POST(req: Request) {
  const provider = resolveProvider(req);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const pluginId = typeof body?.plugin === 'string' ? body.plugin.trim() : '';
  const action: PluginManageAction = ACTIONS.includes(body?.action) ? body.action : 'disable';
  if (!pluginId) {
    return NextResponse.json({ error: 'A plugin id is required' }, { status: 400 });
  }
  try {
    await managePlugin(provider, pluginId, action);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not update plugin' }, { status: 400 });
  }
  return NextResponse.json({ provider, plugins: await listPlugins(provider, { refresh: true }), servers: await listMcpServers(provider, { refresh: true }) });
}
