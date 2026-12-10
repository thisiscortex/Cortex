import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { loadSettings } from '@/lib/settings';
import { addMcpServer, listMcpServers, removeMcpServer, type McpServerInput } from '@/lib/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveProvider(req: Request) {
  const settings = loadSettings();
  return normalizeEngineKind(new URL(req.url).searchParams.get('provider')) || settings.defaultProvider;
}

// Lists the active provider's configured MCP servers (with health status) for
// the composer's `/mcp` manager modal.
export async function GET(req: Request) {
  const provider = resolveProvider(req);
  const refresh = new URL(req.url).searchParams.get('refresh') === '1';
  try {
    return NextResponse.json({ provider, servers: await listMcpServers(provider, { refresh }) });
  } catch (error) {
    if (provider !== 'antigravity') throw error;
    return NextResponse.json({ error: 'Could not read Antigravity MCP configuration' }, { status: 500 });
  }
}

// Adds a server, then returns the refreshed list.
export async function POST(req: Request) {
  const provider = resolveProvider(req);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const server: McpServerInput = {
    name: typeof body?.name === 'string' ? body.name.trim() : '',
    transport: body?.transport,
    command: typeof body?.command === 'string' ? body.command.trim() : undefined,
    args: Array.isArray(body?.args) ? body.args.filter((a: unknown) => typeof a === 'string') : undefined,
    url: typeof body?.url === 'string' ? body.url.trim() : undefined,
    env: body?.env && typeof body.env === 'object' ? body.env : undefined,
  };
  try {
    addMcpServer(provider, server);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not add server' }, { status: 400 });
  }
  return NextResponse.json({ provider, servers: await listMcpServers(provider) });
}

// Removes a server by name, then returns the refreshed list.
export async function DELETE(req: Request) {
  const provider = resolveProvider(req);
  const name = new URL(req.url).searchParams.get('name') || '';
  try {
    removeMcpServer(provider, name);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not remove server' }, { status: 400 });
  }
  return NextResponse.json({ provider, servers: await listMcpServers(provider) });
}
